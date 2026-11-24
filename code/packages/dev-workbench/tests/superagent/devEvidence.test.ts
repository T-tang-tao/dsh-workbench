import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectDevSideTestEvidence, resolveEvidenceFile } from '../../src/superagent/host/devEvidence.ts'

const JUNIT = (tests: number, failures: number, errors: number) =>
  `<?xml version="1.0" encoding="utf-8"?><testsuites name="pytest tests"><testsuite name="pytest" errors="${errors}" failures="${failures}" skipped="0" tests="${tests}" time="9.489"><testcase classname="tests.test_ac_matrix" name="test_ac_001" time="0.13" /></testsuite></testsuites>`

const MANIFEST = [
  '# 运行元数据',
  '字段: id|command|exit_code|wall_clock_s|started_at',
  'R1|python -m pytest|exit=0|wall_s=12.613|2026-11-17T15:49:18+08:00',
  'R2|python -m pytest -q tests/test_ac_matrix.py|exit=0|wall_s=2.4|2026-11-17T15:49:31+08:00',
].join('\n')

describe('resolveEvidenceFile', () => {
  const root = join('D:', 'ws', 'project', 'workspace')

  it('接受 workspace 内的相对路径，兼容 file: 前缀与反斜杠', () => {
    expect(resolveEvidenceFile(root, 'reports/a/b.log')?.relative).toBe('reports/a/b.log')
    expect(resolveEvidenceFile(root, 'file:reports\\a\\b.log')?.relative).toBe('reports/a/b.log')
    expect(resolveEvidenceFile(root, 'docs/功能模块/回归验收报告.md')?.relative).toBe('docs/功能模块/回归验收报告.md')
  })

  it('拒绝越界、绝对路径与协议式 locator', () => {
    expect(resolveEvidenceFile(root, '../outside.txt')).toBeUndefined()
    expect(resolveEvidenceFile(root, 'reports/../../outside.txt')).toBeUndefined()
    expect(resolveEvidenceFile(root, 'D:\\elsewhere\\evidence.txt')).toBeUndefined()
    expect(resolveEvidenceFile(root, '/etc/passwd')).toBeUndefined()
    expect(resolveEvidenceFile(root, 'run:run-1')).toBeUndefined()
    expect(resolveEvidenceFile(root, '   ')).toBeUndefined()
  })
})

describe('collectDevSideTestEvidence', () => {
  let root = ''
  const write = async (relative: string, content: string) => {
    const absolute = join(root, relative)
    await mkdir(join(absolute, '..'), { recursive: true })
    await writeFile(absolute, content, 'utf8')
  }

  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'sa-dev-evidence-')) })
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })

  it('从 junit + 运行清单解析出用例数、失败数与退出码', async () => {
    await write('reports/reg/junit.xml', JUNIT(163, 0, 0))
    await write('reports/reg/run-meta.txt', MANIFEST)
    const evidence = await collectDevSideTestEvidence(root, [
      { locator: 'reports/reg/junit.xml', kind: 'file' },
      { locator: 'reports/reg/run-meta.txt', kind: 'file' },
    ])
    expect(evidence).toMatchObject({ tests: 163, failures: 0, errors: 0, exitCode: 0 })
    expect(evidence?.artifacts.sort()).toEqual(['reports/reg/junit.xml', 'reports/reg/run-meta.txt'])
    expect(evidence?.command).toContain('pytest')
  })

  it('没有 junit 时退回 pytest 摘要，并把失败与退出码原样带出', async () => {
    await write('reports/reg/stdout.log', '=== 161 passed, 2 failed, 1 error in 9.93s ===')
    await write('reports/reg/run-meta.txt', 'R1|python -m pytest|exit=1|wall_s=9.9')
    const evidence = await collectDevSideTestEvidence(root, [
      { locator: 'reports/reg/stdout.log', kind: 'file' },
      { locator: 'reports/reg/run-meta.txt', kind: 'file' },
    ])
    expect(evidence).toMatchObject({ tests: 164, failures: 2, errors: 1, exitCode: 1 })
  })

  it('只有退出码、没有通过数时不算解码成功', async () => {
    await write('reports/reg/run-meta.txt', MANIFEST)
    const evidence = await collectDevSideTestEvidence(root, [{ locator: 'reports/reg/run-meta.txt', kind: 'file' }])
    expect(evidence).toBeUndefined()
  })

  it('命令标签取真正的执行命令，不抓 pytest 插件版本串', async () => {
    await write('reports/reg/pytest-plugins.log', [
      'plugins: anyio-4.6.0, pytest-9.2.0, pluggy-1.7.0',
      'rootdir: D:\\Code\\demo\\code',
      '163 passed, 1 warning in 9.93s',
    ].join('\n'))
    await write('reports/reg/run-meta.txt', MANIFEST)
    const evidence = await collectDevSideTestEvidence(root, [
      { locator: 'reports/reg/pytest-plugins.log', kind: 'file' },
      { locator: 'reports/reg/run-meta.txt', kind: 'file' },
    ])
    expect(evidence?.command).toBe('python -m pytest')
    expect(evidence?.command).not.toContain('pluggy')
  })

  it('路径不存在或越界的证据被忽略，不产生证据', async () => {
    const evidence = await collectDevSideTestEvidence(root, [
      { locator: 'reports/missing.log', kind: 'file' },
      { locator: '../outside.txt', kind: 'file' },
      { locator: 'run:run-1', kind: 'run' },
    ])
    expect(evidence).toBeUndefined()
  })

  it('正文只有「163 passed」、没有退出码清单时，退出码保持缺失交给 Eval 判缺项', async () => {
    await write('reports/reg/summary.md', '全部测试通过，163 passed（人工记录，无运行清单）')
    const evidence = await collectDevSideTestEvidence(root, [{ locator: 'reports/reg/summary.md', kind: 'file' }])
    expect(evidence).toMatchObject({ tests: 163, failures: 0 })
    expect(evidence?.exitCode).toBeUndefined()
    expect(evidence?.artifacts).toEqual(['reports/reg/summary.md'])
  })
})