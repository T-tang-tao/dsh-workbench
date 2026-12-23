import { readSourceRevision, sameSourceRevision } from '../../shared/source-revision.ts'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { RunEvidence } from './eval.ts'
import type { ReportRecord } from './schema.ts'

const RUN = /^run:([A-Za-z0-9._-]+)$/
const COMMIT = /^commit:([a-f0-9]{40}|[a-f0-9]{64})$/
const inside = (path: string): boolean => !!path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)

/** Verify file locations against this Assignment's leased checkout, before it is released. */
export async function resolveEngineeringFiles(root: string | undefined, report: ReportRecord): Promise<string[]> {
  if (!root || !report.engineeringReport) return []
  const canonical = await realpath(root).catch(() => undefined)
  if (!canonical) return []
  const accepted = await Promise.all(report.engineeringReport.evidenceLocators.map(async locator => {
    if (/[:\\\u0000-\u001f]/.test(locator) || locator.split('/').some(part => !part || part === '.' || part === '..')
      || !report.evidence.some(item => item.kind === 'file' && item.locator === locator)) return undefined
    try {
      const candidate = resolve(canonical, locator)
      if (!inside(relative(canonical, candidate))) return undefined
      const resolved = await realpath(candidate)
      if (!inside(relative(canonical, resolved)) || !(await lstat(candidate)).isFile()) return undefined
      return locator
    } catch {
      return undefined
    }
  }))
  return accepted.filter((item): item is string => item !== undefined)
}

export function engineeringEvidenceProblems(report: ReportRecord | undefined, resolvedFiles: readonly string[], runs: readonly RunEvidence[], worktreeHead?: string): string[] {
  const engineering = report?.engineeringReport
  if (!report || !engineering) return ['缺少结构化深度审视汇报']
  const passedRun = (locator: string) => {
    const id = RUN.exec(locator)?.[1]
    return id ? runs.find(run => run.taskId === id && run.archiveComplete && run.effectivePass && !run.environmentOverride
      && (!run.status || run.status === 'completed')) : undefined
  }
  const locators = engineering.evidenceLocators
  const issues: string[] = []
  if (new Set(locators).size !== locators.length) issues.push('审视证据引用重复')
  for (const locator of locators) {
    const refs = report.evidence.filter(item => item.locator === locator)
    const commit = COMMIT.exec(locator)?.[1]
    const valid = commit
      ? refs.some(item => item.kind === 'commit') && commit === worktreeHead
      : RUN.test(locator)
        ? refs.some(item => item.kind === 'test') && Boolean(passedRun(locator))
        : refs.some(item => item.kind === 'file') && resolvedFiles.includes(locator)
    if (!valid) issues.push(`不可核验的审视证据：${locator}`)
  }
  const measurement = engineering.performance
  if (measurement.status === 'measured') {
    const { baselineRun, candidateRun } = measurement
    const baseline = passedRun(baselineRun)
    const candidate = passedRun(candidateRun)
    if (baselineRun === candidateRun || !baseline || !candidate || !locators.includes(baselineRun) || !locators.includes(candidateRun)) {
      issues.push('性能基线与改动后记录须分别引用已归档通过的真实运行')
    } else if (!baseline.environment || !candidate.environment || baseline.environment.id !== candidate.environment.id
      || baseline.environment.revision !== candidate.environment.revision) {
      issues.push('性能对比必须具有相同的运行环境 ID 与真实归档环境版本')
    } else if (!readSourceRevision(baseline.sourceRevision) || !readSourceRevision(candidate.sourceRevision) || sameSourceRevision(baseline.sourceRevision, candidate.sourceRevision) || baseline.sourceRevision?.root !== candidate.sourceRevision?.root || (baseline.sourceRevision?.kind === 'directory') !== (candidate.sourceRevision?.kind === 'directory')) {
      issues.push('性能优化对比需要不同的、可核验的基线与候选源码提交')
    }
  }
  return issues
}
