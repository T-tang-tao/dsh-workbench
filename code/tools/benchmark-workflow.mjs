// Read-only comparator for manually paired Workbench Run Center snapshots; never runs a workload.
import { readFileSync } from 'node:fs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const cases = read(new URL('./benchmark-workflow-cases.json', import.meta.url))
const caseIds = new Set(cases.cases.map(item => item.id))
const terminal = new Set(['COMPLETED', 'FAILED', 'CANCELLED'])
const states = new Set(['CREATED', 'PLANNING', 'READY', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'PAUSED', ...terminal])
const goodTime = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
function check(ok, message) { if (!ok) throw new Error(message) }
function comparableText(value) { return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120 }
const labels = ['fixture', 'environment', 'model', 'policy']

function collect(snapshotPath, manifestPath) {
  const snapshot = read(snapshotPath)
  const manifest = read(manifestPath)
  check(snapshot.schemaVersion === 1 && Array.isArray(snapshot.runs) && Number.isFinite(Date.parse(snapshot.capturedAt)), 'snapshot schema/time invalid')
  check(manifest.suiteVersion === cases.version, 'manifest suite version mismatch')
  check(typeof manifest.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(manifest.commit), 'manifest must identify the exact source commit')
  check(labels.every(key => comparableText(manifest[key])), 'manifest needs fixture, environment, model and policy labels')
  check(Array.isArray(manifest.samples) && manifest.samples.length > 0, 'manifest needs paired case samples')
  const tickets = new Map()
  for (const row of snapshot.runs) {
    check(row && comparableText(row.ticketId) && states.has(row.ticketStatus), 'invalid ticket row in snapshot')
    const rows = tickets.get(row.ticketId) ?? []
    rows.push(row)
    tickets.set(row.ticketId, rows)
  }
  const seenSlots = new Set()
  const seenTickets = new Set()
  const samples = manifest.samples.map(pair => {
    check(pair && caseIds.has(pair.caseId) && Number.isInteger(pair.repeat) && pair.repeat > 0 && comparableText(pair.ticketId), 'invalid case pairing')
    const slot = `${pair.caseId}:${pair.repeat}`
    check(!seenSlots.has(slot) && !seenTickets.has(pair.ticketId), 'duplicate case repeat or Ticket')
    seenSlots.add(slot)
    seenTickets.add(pair.ticketId)
    const rows = tickets.get(pair.ticketId)
    if (!rows?.length) return { slot, state: 'missing' }
    check(rows.every(row => row.ticketStatus === rows[0].ticketStatus), `inconsistent state for ${slot}`)
    const status = rows[0].ticketStatus
    const attempts = rows.filter(row => row.assignmentId)
    check(attempts.every(row => comparableText(row.assignmentId))
      && new Set(attempts.map(row => row.assignmentId)).size === attempts.length, `repeated or invalid Assignment for ${slot}`)
    const completeTiming = terminal.has(status) && attempts.length > 0
      && attempts.every(row => row.assignmentStatus === 'ENDED' && goodTime(row.durationMs))
    return {
      slot, state: status,
      attempts: attempts.length,
      hasSession: attempts.some(row => comparableText(row.sessionId)),
      timedOut: attempts.some(row => row.assignmentEndReason === 'TIMEOUT'),
      ...(completeTiming ? { recordedRunMs: attempts.reduce((total, row) => total + row.durationMs, 0) } : {}),
    }
  }).sort((a, b) => a.slot.localeCompare(b.slot))
  const terminalCount = samples.filter(item => terminal.has(item.state)).length
  const durations = samples.flatMap(item => goodTime(item.recordedRunMs) ? [item.recordedRunMs] : []).sort((a, b) => a - b)
  const count = durations.length
  return {
    commit: manifest.commit,
    conditions: Object.fromEntries(labels.map(key => [key, manifest[key]])),
    capturedAt: snapshot.capturedAt,
    samples,
    summary: {
      planned: samples.length, terminal: terminalCount,
      completed: samples.filter(item => item.state === 'COMPLETED').length,
      failed: samples.filter(item => item.state === 'FAILED').length,
      cancelled: samples.filter(item => item.state === 'CANCELLED').length,
      missing: samples.filter(item => item.state === 'missing').length,
      withSession: samples.filter(item => item.hasSession).length,
      withTimeout: samples.filter(item => item.timedOut).length,
      durationSamples: count,
      medianRecordedRunMs: count >= 3 ? (durations[Math.floor((count - 1) / 2)] + durations[Math.floor(count / 2)]) / 2 : null,
    },
  }
}

try {
  const args = process.argv.slice(2)
  check(args.length === 2 || args.length === 5 && args[2] === '--against',
    'usage: benchmark-workflow.mjs snapshot.json manifest.json [--against baseline-snapshot.json baseline-manifest.json]')
  const candidate = collect(args[0], args[1])
  const report = { suiteVersion: cases.version, candidate }
  if (args.length === 5) {
    const baseline = collect(args[3], args[4])
    check(labels.every(key => candidate.conditions[key] === baseline.conditions[key]), 'conditions differ: cannot compare')
    check(candidate.samples.length === baseline.samples.length &&
      candidate.samples.every((item, index) => item.slot === baseline.samples[index].slot), 'case/repeat sets differ: cannot compare')
    check([...caseIds].every(caseId => candidate.samples.some(item => item.slot.startsWith(`${caseId}:`))), 'all suite cases must be represented to compare')
    check(candidate.summary.terminal === candidate.summary.planned && baseline.summary.terminal === baseline.summary.planned,
      'comparison requires terminal records for every paired case')
    report.baseline = baseline
    const durationSamplesMatch = candidate.samples.every((item, index) =>
      goodTime(item.recordedRunMs) === goodTime(baseline.samples[index].recordedRunMs))
    report.comparison = {
      completedDelta: candidate.summary.completed - baseline.summary.completed,
      medianRecordedRunMsDelta: durationSamplesMatch && candidate.summary.medianRecordedRunMs !== null && baseline.summary.medianRecordedRunMs !== null
        ? candidate.summary.medianRecordedRunMs - baseline.summary.medianRecordedRunMs : null,
    }
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
} catch (error) {
  process.stderr.write(`Workflow benchmark: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
