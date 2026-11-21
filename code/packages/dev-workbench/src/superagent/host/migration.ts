import { createHash } from 'node:crypto'

export type MigrationEntity = { id: string; [key: string]: unknown }
export type MigrationEntities = Record<string, readonly MigrationEntity[]>

export interface MigrationSnapshot {
  schemaVersion: number
  capturedAt: string
  entities: Record<string, MigrationEntity[]>
  entityCounts: Record<string, number>
  checksum: string
}

export interface MigrationPlan {
  migrationId: string
  sourceChecksum: string
  targetChecksum: string
  sourceSchemaVersion: number
  targetSchemaVersion: number
  dryRun: true
  ready: boolean
  blockers: string[]
  sourceEntities: Record<string, MigrationEntity[]>
  mappings: { kind: string; id: string; action: 'add' | 'update' | 'keep' }[]
  counts: { missing: number; changed: number; extra: number; duplicates: number }
}

export interface MigrationApplyResult {
  snapshot: MigrationSnapshot
  rollbackSnapshot: MigrationSnapshot
  added: number
  changed: number
  skipped: number
  report: { status: 'applied'; migrationId: string; sourceChecksum: string; targetChecksum: string; added: number; changed: number; skipped: number }
}

export interface ShadowReadDifference {
  id: string
  kind: 'missing' | 'changed' | 'extra'
}
export interface ShadowReadReport {
  matched: number
  changed: number
  missing: number
  extra: number
  consistent: boolean
  differences: ShadowReadDifference[]
}

export interface RollbackReport {
  restored: MigrationSnapshot
  report: { status: 'restored'; fromChecksum: string; toChecksum: string; restoredEntities: number }
}

export interface MigrationCheckInput {
  source: MigrationSnapshot
  target: MigrationSnapshot
  shadowSource: readonly MigrationEntity[]
  shadowTarget: readonly MigrationEntity[]
}

export interface MigrationCheckView {
  migrationId: string
  sourceChecksum: string
  targetChecksum: string
  sourceSchemaVersion: number
  targetSchemaVersion: number
  capturedAt: string
  dryRun: true
  ready: boolean
  blockers: string[]
  counts: { missing: number; changed: number; extra: number; duplicates: number }
  shadow: ShadowReadReport
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, stableValue(entry)]))
  }
  return value
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value))
}

function digest(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

function cloneEntities(entities: MigrationEntities): Record<string, MigrationEntity[]> {
  return Object.fromEntries(Object.entries(entities).sort(([left], [right]) => left.localeCompare(right)).map(([kind, values]) => [
    kind,
    values.map(value => ({ ...value })).sort((left, right) => left.id.localeCompare(right.id) || stableJson(left).localeCompare(stableJson(right))),
  ]))
}

function indexEntities(values: readonly MigrationEntity[]): { map: Map<string, MigrationEntity>; duplicates: number } {
  const map = new Map<string, MigrationEntity>()
  let duplicates = 0
  for (const value of values) {
    if (map.has(value.id)) duplicates += 1
    map.set(value.id, value)
  }
  return { map, duplicates }
}

function snapshotPayload(snapshot: Pick<MigrationSnapshot, 'schemaVersion' | 'entities'>): unknown {
  return { schemaVersion: snapshot.schemaVersion, entities: cloneEntities(snapshot.entities) }
}

function withId(id: string, value: object): MigrationEntity {
  return { id, ...(value as Record<string, unknown>) }
}

/** Converts the current SuperAgent ledger into a stable, read-only migration input. */
export function migrationEntitiesForProject(input: {
  tickets: readonly object[]
  assignments: readonly object[]
  sessions: readonly object[]
  isolations: readonly object[]
  reports: readonly object[]
  events: readonly object[]
}): MigrationEntities {
  const ids: Record<string, string> = {
    tickets: 'ticketId', assignments: 'assignmentId', sessions: 'sessionId',
    isolations: 'isolationId', reports: 'reportId', events: 'eventId',
  }
  return Object.fromEntries(Object.entries(input).map(([kind, values]) => {
    const idField = ids[kind]
    if (!idField) throw new Error(`未知迁移实体类型：${kind}`)
    return [kind, values.map(value => {
      const row = value as Record<string, unknown>
      const id = row[idField]
      if (typeof id !== 'string' || !id) throw new Error(`迁移实体 ${kind} 缺少稳定 ID`)
      return withId(id, row)
    })]
  }))
}

export function buildMigrationCheck(input: MigrationCheckInput): MigrationCheckView {
  const plan = planIncrementalMigration(input.source, input.target)
  const shadow = reconcileShadowRead(input.shadowSource, input.shadowTarget, row => `${String(row.kind ?? 'entity')}:${row.id}`)
  return {
    migrationId: plan.migrationId,
    sourceChecksum: plan.sourceChecksum,
    targetChecksum: plan.targetChecksum,
    sourceSchemaVersion: plan.sourceSchemaVersion,
    targetSchemaVersion: plan.targetSchemaVersion,
    capturedAt: input.target.capturedAt,
    dryRun: true,
    ready: plan.ready,
    blockers: [...plan.blockers],
    counts: { ...plan.counts },
    shadow,
  }
}

export function captureMigrationSnapshot(input: { schemaVersion: number; entities: MigrationEntities; capturedAt: string }): MigrationSnapshot {
  const entities = cloneEntities(input.entities)
  const entityCounts = Object.fromEntries(Object.entries(entities).map(([kind, values]) => [kind, values.length]))
  return {
    schemaVersion: input.schemaVersion,
    capturedAt: input.capturedAt,
    entities,
    entityCounts,
    checksum: digest(snapshotPayload({ schemaVersion: input.schemaVersion, entities })),
  }
}

export function planIncrementalMigration(source: MigrationSnapshot, target: MigrationSnapshot): MigrationPlan {
  const kinds = new Set([...Object.keys(source.entities), ...Object.keys(target.entities)])
  const mappings: MigrationPlan['mappings'] = []
  let missing = 0
  let changed = 0
  let extra = 0
  let duplicates = 0
  const blockers: string[] = []
  for (const kind of [...kinds].sort()) {
    const sourceIndex = indexEntities(source.entities[kind] ?? [])
    const targetIndex = indexEntities(target.entities[kind] ?? [])
    duplicates += sourceIndex.duplicates + targetIndex.duplicates
    for (const [id, value] of sourceIndex.map) {
      const current = targetIndex.map.get(id)
      if (!current) { missing += 1; mappings.push({ kind, id, action: 'add' }); continue }
      if (stableJson(current) !== stableJson(value)) { changed += 1; mappings.push({ kind, id, action: 'update' }) }
      else mappings.push({ kind, id, action: 'keep' })
    }
    for (const id of targetIndex.map.keys()) if (!sourceIndex.map.has(id)) extra += 1
  }
  if (duplicates > 0) blockers.push('迁移输入存在重复实体 ID')
  return {
    migrationId: digest({ source: source.checksum, target: target.checksum, sourceSchemaVersion: source.schemaVersion, targetSchemaVersion: target.schemaVersion }).slice(0, 24),
    sourceChecksum: source.checksum,
    targetChecksum: target.checksum,
    sourceSchemaVersion: source.schemaVersion,
    targetSchemaVersion: target.schemaVersion,
    dryRun: true,
    ready: blockers.length === 0,
    blockers,
    sourceEntities: cloneEntities(source.entities),
    mappings,
    counts: { missing, changed, extra, duplicates },
  }
}

export function applyMigrationPlan(plan: MigrationPlan, target: MigrationSnapshot, capturedAt = target.capturedAt): MigrationApplyResult {
  if (!plan.ready) throw new Error(`迁移计划不可执行：${plan.blockers.join('；')}`)
  const source = captureMigrationSnapshot({ schemaVersion: plan.sourceSchemaVersion, entities: plan.sourceEntities, capturedAt: target.capturedAt })
  if (source.checksum !== plan.sourceChecksum) throw new Error('迁移源快照已变化，请重新 dry-run')
  if (plan.targetChecksum !== target.checksum) {
    const replay = planIncrementalMigration(source, target)
    if (replay.ready && replay.counts.missing === 0 && replay.counts.changed === 0) {
      return { snapshot: target, rollbackSnapshot: target, added: 0, changed: 0, skipped: replay.mappings.length, report: { status: 'applied', migrationId: plan.migrationId, sourceChecksum: source.checksum, targetChecksum: target.checksum, added: 0, changed: 0, skipped: replay.mappings.length } }
    }
    throw new Error('迁移目标快照已变化，请重新 dry-run')
  }
  if (source.checksum !== plan.sourceChecksum) throw new Error('迁移源快照已变化，请重新 dry-run')
  return applyMigrationPlanFromSnapshots(plan, source, target, capturedAt)
}

/** Applies source records while keeping source/target checksum checks explicit. */
export function applyMigrationPlanFromSnapshots(plan: MigrationPlan, source: MigrationSnapshot, target: MigrationSnapshot, capturedAt = target.capturedAt): MigrationApplyResult {
  if (!plan.ready) throw new Error(`迁移计划不可执行：${plan.blockers.join('；')}`)
  if (plan.sourceChecksum !== source.checksum || plan.targetChecksum !== target.checksum) throw new Error('迁移输入快照已变化，请重新 dry-run')
  const rollbackSnapshot = captureMigrationSnapshot({ schemaVersion: target.schemaVersion, entities: target.entities, capturedAt: target.capturedAt })
  const entities = cloneEntities(target.entities)
  let added = 0
  let changed = 0
  let skipped = 0
  for (const [kind, sourceValues] of Object.entries(source.entities)) {
    const targetIndex = indexEntities(entities[kind] ?? [])
    const sourceIndex = indexEntities(sourceValues)
    const next = [...(entities[kind] ?? [])]
    for (const [id, value] of sourceIndex.map) {
      const current = targetIndex.map.get(id)
      if (!current) { next.push({ ...value }); added += 1 }
      else if (stableJson(current) !== stableJson(value)) {
        const index = next.findIndex(item => item.id === id)
        if (index >= 0) next[index] = { ...value }
        changed += 1
      } else skipped += 1
    }
    entities[kind] = next
  }
  const snapshot = captureMigrationSnapshot({ schemaVersion: target.schemaVersion, entities, capturedAt })
  return { snapshot, rollbackSnapshot, added, changed, skipped, report: { status: 'applied', migrationId: plan.migrationId, sourceChecksum: source.checksum, targetChecksum: target.checksum, added, changed, skipped } }
}

export function reconcileShadowRead<T>(oldRows: readonly T[], newRows: readonly T[], keyOf: (row: T) => string): ShadowReadReport {
  const oldMap = new Map(oldRows.map(row => [keyOf(row), row]))
  const newMap = new Map(newRows.map(row => [keyOf(row), row]))
  const differences: ShadowReadDifference[] = []
  let matched = 0
  let changed = 0
  for (const [id, row] of oldMap) {
    const next = newMap.get(id)
    if (!next) { differences.push({ id, kind: 'missing' }); continue }
    if (stableJson(row) !== stableJson(next)) { changed += 1; differences.push({ id, kind: 'changed' }) }
    else matched += 1
  }
  let extra = 0
  for (const id of newMap.keys()) if (!oldMap.has(id)) { extra += 1; differences.push({ id, kind: 'extra' }) }
  return { matched, changed, missing: differences.filter(item => item.kind === 'missing').length, extra, consistent: differences.length === 0, differences }
}

export function rollbackMigration(current: MigrationSnapshot, rollbackSnapshot: MigrationSnapshot, capturedAt = new Date().toISOString()): RollbackReport {
  const restored = captureMigrationSnapshot({ schemaVersion: rollbackSnapshot.schemaVersion, entities: rollbackSnapshot.entities, capturedAt })
  return {
    restored,
    report: { status: 'restored', fromChecksum: current.checksum, toChecksum: restored.checksum, restoredEntities: Object.values(restored.entityCounts).reduce((sum, count) => sum + count, 0) },
  }
}
