import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const generated = resolve(root, 'packages/dev-workbench/lib/types/superagent/host/migration.js')
let migration
try {
  migration = await import(pathToFileURL(generated).href)
} catch (error) {
  throw new Error(`找不到已生成的迁移模块：${generated}。请先运行 pnpm typecheck 或 pnpm build。原因：${error.message}`)
}

function option(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : fallback
}

const count = Number(option('--count', process.env.MIGRATION_BENCHMARK_COUNT ?? '5000'))
if (!Number.isSafeInteger(count) || count < 100 || count > 100000) throw new Error('--count 必须是 100..100000 的整数')
const output = option('--out')
const capturedAt = '2026-11-21T00:00:00.000Z'
const sourceEntities = {
  tickets: Array.from({ length: count }, (_, index) => ({ id: `T-${String(index + 1).padStart(6, '0')}`, status: 'READY', revision: 1, projectId: 'benchmark' })),
  reports: Array.from({ length: Math.max(100, Math.floor(count / 10)) }, (_, index) => ({ id: `R-${String(index + 1).padStart(6, '0')}`, ticketId: `T-${String(index + 1).padStart(6, '0')}`, state: 'ready' })),
}
const targetEntities = {
  tickets: sourceEntities.tickets
    .filter((_, index) => index % 20 !== 0)
    .map((ticket, index) => index % 19 === 0 ? { ...ticket, status: 'RUNNING', revision: 2 } : ticket)
    .concat(Array.from({ length: Math.floor(count / 20) }, (_, index) => ({ id: `T-extra-${String(index + 1).padStart(6, '0')}`, status: 'ORPHANED', revision: 1, projectId: 'benchmark' }))),
  reports: sourceEntities.reports,
}
const rows = snapshot => Object.entries(snapshot.entities).flatMap(([kind, values]) => values.map(value => ({ kind, ...value })))
const measure = async (fn) => {
  const started = performance.now()
  const value = await fn()
  return { value, durationMs: Number((performance.now() - started).toFixed(3)) }
}

const snapshots = await measure(async () => ({
  source: migration.captureMigrationSnapshot({ schemaVersion: 1, entities: sourceEntities, capturedAt }),
  target: migration.captureMigrationSnapshot({ schemaVersion: 2, entities: targetEntities, capturedAt }),
}))
const planning = await measure(() => migration.planIncrementalMigration(snapshots.value.source, snapshots.value.target))
const shadowBefore = await measure(() => migration.reconcileShadowRead(rows(snapshots.value.source), rows(snapshots.value.target), row => `${row.kind}:${row.id}`))
const applying = await measure(() => migration.applyMigrationPlan(planning.value, snapshots.value.target))
const shadowAfter = await measure(() => migration.reconcileShadowRead(rows(snapshots.value.source), rows(applying.value.snapshot), row => `${row.kind}:${row.id}`))
const totalMs = snapshots.durationMs + planning.durationMs + shadowBefore.durationMs + applying.durationMs + shadowAfter.durationMs
const result = {
  benchmark: 'P6-006 migration rehearsal',
  capturedAt,
  entityCount: Object.values(sourceEntities).reduce((sum, values) => sum + values.length, 0),
  sourceChecksum: snapshots.value.source.checksum,
  targetChecksum: snapshots.value.target.checksum,
  counts: planning.value.counts,
  applied: { added: applying.value.added, changed: applying.value.changed, skipped: applying.value.skipped },
  shadowBefore: shadowBefore.value,
  shadowAfter: shadowAfter.value,
  timingsMs: { snapshots: snapshots.durationMs, plan: planning.durationMs, shadowBefore: shadowBefore.durationMs, apply: applying.durationMs, shadowAfter: shadowAfter.durationMs, total: Number(totalMs.toFixed(3)) },
  throughputEntitiesPerSecond: Number((Object.values(sourceEntities).reduce((sum, values) => sum + values.length, 0) / (totalMs / 1000)).toFixed(2)),
  note: '基准用于当前环境的可复现测量，不构成生产容量承诺；target 保留 extra 实体，shadowAfter 因此会明确报告 extra 差异。',
}
if (output) {
  const path = resolve(process.cwd(), output)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
}
console.log(JSON.stringify(result, null, 2))
