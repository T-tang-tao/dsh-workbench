import type { ProjectInitSource, ProjectInitSourceScan } from '../shared/api.js'

export function canContinueProjectSource(source: ProjectInitSource, path: string, scanning: boolean, error: string, scan?: Pick<ProjectInitSourceScan, 'exists' | 'isDirectory'>): boolean {
  if (scanning || error) return false
  return source !== 'existing' || (!!path.trim() && scan?.exists === true && scan.isDirectory === true)
}

export function canConfirmInitDefaults(plan: { planDigest: string; pendingDecisions?: readonly unknown[] }, acceptedDigest: string): boolean {
  return !plan.pendingDecisions?.length || (!!plan.planDigest && plan.planDigest === acceptedDigest)
}

export function collectDiagnostics(errors: readonly string[]): { summary: string; detail: string }[] {
  const unique = new Map<string, { summary: string; detail: string }>()
  for (const raw of errors) {
    const error = raw.trim()
    if (!error) continue
    const block = error.indexOf('Traceback (most recent call last):')
    const second = block < 0 ? -1 : error.indexOf('Traceback (most recent call last):', block + 1)
    // Split duplicate pytest stdout/stderr copies without clipping a legitimately chained exception.
    const first = second > 0 ? error.slice(0, second).trim() : error
    const detail = second > 0 && error.slice(second).trim() === first ? first : error
    const lines = detail.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const summary = (lines.filter(line => /^(?:[\w.]*Error|[\w.]*Exception|ERROR|Failed)[:\s]/i.test(line)).at(-1) ?? lines[0]).slice(0, 700)
    const old = unique.get(summary)
    if (!old || old.detail.length < detail.length) unique.set(summary, { summary, detail })
  }
  return [...unique.values()]
}

type ArchivedOutcome = { status: 'success' | 'fail' | 'error' | 'skip' | 'skipped'; digest: string }
export function archivedCaseOutcomes(content: string, runId: string): Map<string, ArchivedOutcome> {
  const results = new Map<string, ArchivedOutcome>()
  const report = JSON.parse(content) as { run_id?: unknown; cases?: unknown }
  if (report?.run_id !== runId || !Array.isArray(report.cases)) return results
  for (const row of report.cases) {
    if (!row || typeof row.nodeid !== 'string' || typeof row.instance_digest !== 'string' || row.identity_source !== 'canonical'
      || row.out_of_scope || !row.finalized || (!row.executed && !['skip', 'skipped'].includes(row.status))
      || !['success', 'fail', 'error', 'skip', 'skipped'].includes(row.status)) continue
    results.set(row.nodeid, { status: row.status, digest: row.instance_digest })
  }
  return results
}
