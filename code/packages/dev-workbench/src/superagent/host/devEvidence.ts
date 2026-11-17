import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

/**
 * 开发侧等效测试证据（F18）。
 *
 * 有些项目的工作台 `test_entry`（`testcases/`）没有自动化用例，`collect` 返回 0，
 * 跑不出正式 run；测试写在开发侧（如 `code/tests/`），证据是 pytest 输出、junit xml
 * 与运行清单。这里从 Report 的 file 证据里**重新解析**产物：用例数、失败/错误数、
 * 进程退出码都取自文件本身，不采信 Worker 的 note 自述；Eval 据此判定并标注来源。
 */

/** 解析产物时的读取上限：只取摘要与退出码，不整份载入超大日志。 */
const MAX_READ_BYTES = 512 * 1024
/** 超过该大小的证据文件不按文本解析（避免把镜像/压缩包读进内存）。 */
const MAX_FILE_BYTES = 8 * 1024 * 1024

export interface DevSideTestEvidence {
  /** 用例总数：优先 junit 汇总，其次 pytest 摘要。 */
  tests: number
  failures: number
  errors: number
  /** 证据文件里记录的进程退出码；缺失即视为证据不完整。 */
  exitCode?: number
  /** 已校验存在、且位于 workspace/ 内的证据文件（相对 workspace/ 的 POSIX 路径）。 */
  artifacts: string[]
  /** 提供用例数字的文件。 */
  summaryFile?: string
  /** 证据里出现的执行命令（仅用于标注来源）。 */
  command?: string
}

export interface EvidenceRef {
  locator: string
  kind: string
}

interface TestSummary {
  tests: number
  failures: number
  errors: number
  skipped: number
  source: 'junit' | 'pytest'
}

const JUNIT_SUITE = /<testsuite\b([^>]*)>/g

function attrNumber(name: string, attrs: string): number | undefined {
  const match = new RegExp(`\\b${name}="(\\d+)"`).exec(attrs)
  return match ? Number(match[1]) : undefined
}

function parseJunit(text: string): TestSummary | undefined {
  if (!text.includes('<testsuite')) return undefined
  let best: TestSummary | undefined
  for (const match of text.matchAll(JUNIT_SUITE)) {
    const tests = attrNumber('tests', match[1])
    if (tests === undefined) continue
    const summary: TestSummary = {
      tests,
      failures: attrNumber('failures', match[1]) ?? 0,
      errors: attrNumber('errors', match[1]) ?? 0,
      skipped: attrNumber('skipped', match[1]) ?? 0,
      source: 'junit',
    }
    if (!best || summary.tests > best.tests) best = summary
  }
  return best
}

function parsePytestSummary(text: string): TestSummary | undefined {
  const passed = /(\d+)\s+passed/.exec(text)
  if (!passed) return undefined
  const failed = Number(/(\d+)\s+failed/.exec(text)?.[1] ?? 0)
  const errors = Number(/(\d+)\s+errors?\b/.exec(text)?.[1] ?? 0)
  const skipped = Number(/(\d+)\s+skipped/.exec(text)?.[1] ?? 0)
  return { tests: Number(passed[1]) + failed + errors + skipped, failures: failed, errors, skipped, source: 'pytest' }
}

function parseExitCode(text: string): number | undefined {
  const match = /(?:^|[\s|,;（(])exit(?:_code)?\s*[:=]\s*(-?\d+)/i.exec(text)
    ?? /退出码\s*[:：=]?\s*(-?\d+)/.exec(text)
  return match ? Number(match[1]) : undefined
}

/**
 * 抓证据里的执行命令，只用于标注来源。按可信度排序取第一档命中：
 * 显式 `python -m pytest` > 行首命令 > 其他；并排除 `pytest-9.2.0` 这类版本串。
 */
const COMMAND_PATTERNS = [
  /python(?:\.exe)?\s+-m\s+pytest[^\r\n|]{0,120}/i,
  /^[^\S\r\n]*(?:pytest|npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|go\s+test|dotnet\s+test|mvn\s+\S*test\S*|gradle\s+\S*test\S*)[^\r\n|]{0,120}/im,
  /\b(?:pytest|npm\s+test|pnpm\s+test|go\s+test|dotnet\s+test)[^\r\n|-][^\r\n|]{0,118}/i,
] as const

function parseCommand(text: string): string | undefined {
  for (const pattern of COMMAND_PATTERNS) {
    const match = pattern.exec(text)
    if (!match) continue
    // `pytest-9.2.0, pluggy-1.7.0` 是插件版本行，不是命令
    if (/^(?:pytest|pnpm|npm)\s*-\D*\d+\.\d+/i.test(match[0].trim())) continue
    return match[0].trim()
  }
  return undefined
}

/** 把 Report 证据 locator 解析成 workspace 内的文件；越界、绝对路径与协议式 locator 一律拒绝。 */
export function resolveEvidenceFile(workspaceDir: string, locator: string): { absolute: string; relative: string } | undefined {
  const raw = locator.trim().replace(/^file:/i, '').replace(/^dev:/i, '').trim()
  if (!raw) return undefined
  const normalized = raw.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) return undefined
  // run:/task: 之类协议式 locator 不是文件路径
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized)) return undefined
  const absolute = resolve(workspaceDir, normalized)
  const rel = relative(workspaceDir, absolute)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return { absolute, relative: rel.replace(/\\/g, '/') }
}

/**
 * 从 Report 证据里解析开发侧测试证据。找不到任何可解析产物时返回 undefined，
 * 由 Eval 判为「没有测试证据」，而不是静默放行。
 */
export async function collectDevSideTestEvidence(workspaceDir: string, evidence: EvidenceRef[]): Promise<DevSideTestEvidence | undefined> {
  let best: TestSummary | undefined
  let bestFile: string | undefined
  let exitCode: number | undefined
  let command: string | undefined
  const artifacts = new Set<string>()

  for (const item of evidence) {
    const path = resolveEvidenceFile(workspaceDir, item.locator)
    if (!path || artifacts.has(path.relative)) continue
    let text: string
    try {
      const info = await stat(path.absolute)
      if (!info.isFile() || info.size > MAX_FILE_BYTES) continue
      text = (await readFile(path.absolute, 'utf8')).slice(0, MAX_READ_BYTES)
    } catch {
      continue
    }
    const junit = parseJunit(text)
    const pytest = junit ? undefined : parsePytestSummary(text)
    const summary = junit ?? pytest
    if (summary) {
      artifacts.add(path.relative)
      if (!best || (summary.source === 'junit' && best.source !== 'junit') || summary.tests > best.tests) {
        best = summary
        bestFile = path.relative
      }
    }
    const exit = parseExitCode(text)
    if (exit !== undefined) {
      artifacts.add(path.relative)
      exitCode ??= exit
    }
    command ??= parseCommand(text)
  }

  if (!best || artifacts.size === 0) return undefined
  return {
    tests: best.tests,
    failures: best.failures,
    errors: best.errors,
    ...(exitCode === undefined ? {} : { exitCode }),
    artifacts: [...artifacts],
    ...(bestFile ? { summaryFile: bestFile } : {}),
    ...(command ? { command } : {}),
  }
}