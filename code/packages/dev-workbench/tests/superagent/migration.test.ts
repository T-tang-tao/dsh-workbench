import { describe, expect, it } from 'vitest'
import {
  applyMigrationPlan, applyMigrationPlanFromSnapshots, buildMigrationCheck, captureMigrationSnapshot, migrationEntitiesForProject, planIncrementalMigration, reconcileShadowRead, rollbackMigration,
} from '../../src/superagent/host/migration.ts'

const records = {
  tickets: [
    { id: 'T-1', status: 'READY', revision: 1 },
    { id: 'T-2', status: 'COMPLETED', revision: 3 },
  ],
  reports: [{ id: 'R-1', ticketId: 'T-1', state: 'ready' }],
}

describe('P6-005 incremental migration and reconciliation', () => {
  it('creates a deterministic backup snapshot with checksum and duplicate detection', () => {
    const first = captureMigrationSnapshot({ schemaVersion: 1, entities: records, capturedAt: '2026-11-21T10:00:00.000Z' })
    const reordered = captureMigrationSnapshot({ schemaVersion: 1, entities: { reports: records.reports, tickets: [...records.tickets].reverse() }, capturedAt: '2026-11-21T10:00:00.000Z' })
    expect(first.checksum).toHaveLength(64)
    expect(first.checksum).toBe(reordered.checksum)
    expect(first.entityCounts).toEqual({ tickets: 2, reports: 1 })
  })

  it('dry-runs missing, changed, extra, and duplicate mappings without writing', () => {
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities: records, capturedAt: '2026-11-21T10:00:00.000Z' })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities: {
      tickets: [{ id: 'T-1', status: 'RUNNING', revision: 2 }, { id: 'T-1', status: 'RUNNING', revision: 2 }, { id: 'T-3', status: 'READY', revision: 1 }],
      reports: [],
    }, capturedAt: '2026-11-21T10:00:01.000Z' })
    const plan = planIncrementalMigration(source, target)
    expect(plan.dryRun).toBe(true)
    expect(plan.counts).toMatchObject({ missing: 2, changed: 1, extra: 1, duplicates: 1 })
    expect(plan.ready).toBe(false)
    expect(plan.blockers).toContain('迁移输入存在重复实体 ID')
  })

  it('applies an approved plan idempotently and keeps a rollback report', () => {
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities: records, capturedAt: '2026-11-21T10:00:00.000Z' })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities: { tickets: [{ id: 'T-1', status: 'READY', revision: 1 }], reports: [] }, capturedAt: '2026-11-21T10:00:01.000Z' })
    const plan = planIncrementalMigration(source, target)
    expect(plan.ready).toBe(true)
    const applied = applyMigrationPlan(plan, target)
    expect(applied.changed).toBe(0)
    expect(applied.added).toBe(2)
    const replay = applyMigrationPlan(plan, applied.snapshot)
    expect(replay.added).toBe(0)
    expect(replay.changed).toBe(0)
    const rolledBack = rollbackMigration(applied.snapshot, applied.rollbackSnapshot)
    expect(rolledBack.restored.checksum).toBe(applied.rollbackSnapshot.checksum)
    expect(rolledBack.report.status).toBe('restored')
  })

  it('builds a read-only project migration check from stable ledger IDs', () => {
    const entities = migrationEntitiesForProject({
      tickets: [{ ticketId: 'T-1', status: 'READY' }],
      assignments: [], sessions: [], isolations: [], reports: [], events: [],
    })
    expect(entities.tickets[0]).toMatchObject({ id: 'T-1', ticketId: 'T-1' })
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities, capturedAt: '2026-11-21T10:00:00.000Z' })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities, capturedAt: '2026-11-21T10:00:00.000Z' })
    const rows = (snapshot: typeof source) => Object.entries(snapshot.entities).flatMap(([kind, values]) => values.map(value => ({ kind, ...value })))
    const view = buildMigrationCheck({ source, target, shadowSource: rows(source), shadowTarget: rows(target) })
    expect(view).toMatchObject({ dryRun: true, ready: true, counts: { missing: 0, changed: 0, extra: 0, duplicates: 0 }, shadow: { consistent: true } })
    expect(view.sourceSchemaVersion).toBe(1)
    expect(view.targetSchemaVersion).toBe(2)
  })


  it('blocks stale source/target snapshots and missing stable IDs', () => {
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities: records, capturedAt: '2026-11-21T10:00:00.000Z' })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities: { tickets: [{ id: 'T-1', status: 'READY', revision: 1 }], reports: [] }, capturedAt: '2026-11-21T10:00:01.000Z' })
    const plan = planIncrementalMigration(source, target)
    const changedSource = captureMigrationSnapshot({ schemaVersion: 1, entities: { ...records, tickets: [{ ...records.tickets[0], status: 'FAILED' }, records.tickets[1]] }, capturedAt: source.capturedAt })
    expect(() => applyMigrationPlanFromSnapshots(plan, changedSource, target)).toThrow('迁移输入快照已变化')
    const changedTarget = captureMigrationSnapshot({ schemaVersion: 2, entities: { tickets: [{ id: 'T-1', status: 'RUNNING', revision: 2 }], reports: [] }, capturedAt: target.capturedAt })
    expect(() => applyMigrationPlan(plan, changedTarget)).toThrow('迁移目标快照已变化')
    expect(() => migrationEntitiesForProject({ tickets: [{ ticketId: '' }], assignments: [], sessions: [], isolations: [], reports: [], events: [] })).toThrow('缺少稳定 ID')
  })

  it('does not apply plans blocked by duplicate IDs', () => {
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities: { tickets: [{ id: 'T-1' }, { id: 'T-1' }] }, capturedAt: '2026-11-21T10:00:00.000Z' })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities: { tickets: [] }, capturedAt: '2026-11-21T10:00:01.000Z' })
    const plan = planIncrementalMigration(source, target)
    expect(plan.ready).toBe(false)
    expect(() => applyMigrationPlan(plan, target)).toThrow('迁移计划不可执行')
  })
  it('reports shadow-read mismatches without modifying either side', () => {
    const report = reconcileShadowRead(
      [{ id: 'T-1', status: 'READY' }, { id: 'T-2', status: 'DONE' }],
      [{ id: 'T-1', status: 'READY' }, { id: 'T-2', status: 'FAILED' }, { id: 'T-3', status: 'READY' }],
      item => item.id,
    )
    expect(report).toMatchObject({ matched: 1, changed: 1, missing: 0, extra: 1, consistent: false })
    expect(report.differences).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'T-2', kind: 'changed' }),
      expect.objectContaining({ id: 'T-3', kind: 'extra' }),
    ]))
  })
})
