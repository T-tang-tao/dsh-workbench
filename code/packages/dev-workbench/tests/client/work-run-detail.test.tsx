import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Run, Work } from '../../src/shared/api.js'
import { WorkRunSection, filterLogLines, redactLogText, isRunActive, runExecutorLabel, runStatusLabel } from '../../src/client/WorkRunSection.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const run = (patch: Partial<Run> = {}): Run => ({
  runId: '00000000-0000-4000-8000-000000000101',
  workId: '00000000-0000-4000-8000-000000000001',
  executorType: 'test_engine',
  status: 'failed',
  attempt: 2,
  retryOfRunId: '00000000-0000-4000-8000-000000000100',
  retryReason: '修复后重新执行',
  startedAt: '2026-11-18T10:00:00.000Z',
  endedAt: '2026-11-18T10:01:00.000Z',
  exitCode: 1,
  errorSummary: '断言失败：期望状态为 paid，实际为 pending。',
  logRefs: ['python://runs/101/stdout.log'],
  evidenceRefs: [{
    evidenceId: '00000000-0000-4000-8000-000000000201',
    kind: 'test_result',
    sourceSystem: 'python_runtime',
    sourceId: 'python-run-101',
    locator: 'reports/result.json',
    title: '自动化测试报告',
    createdAt: '2026-11-18T10:01:00.000Z',
    metadata: {},
  }],
  metrics: { passed: 8, failed: 1, skipped: 0 },
  environmentFingerprint: 'python-3.12 / windows',
  codeRevision: 'abc1234',
  archiveComplete: true,
  effectivePass: false,
  idempotencyKey: 'work-run-101',
  idempotencyPayloadHash: 'a'.repeat(64),
  statusHistory: [{
    eventId: '00000000-0000-4000-8000-000000000301',
    from: 'running', to: 'failed', reason: '测试断言失败',
    changedBy: 'python_runtime', changedAt: '2026-11-18T10:01:00.000Z', revision: 3,
  }],
  createdAt: '2026-11-18T09:59:00.000Z',
  updatedAt: '2026-11-18T10:01:00.000Z',
  revision: 3,
  ...patch,
})

const work = (runs: Run[]): Work => ({
  workId: '00000000-0000-4000-8000-000000000001',
  title: '订单自动化回归',
  goal: '验证订单支付流程',
  description: '',
  status: 'in_progress',
  priority: 'high',
  origin: { kind: 'manual' },
  projectLinks: [],
  plans: [],
  steps: [],
  planDecisions: [],
  runs,
  artifacts: [],
  createdBy: 'user',
  createdAt: '2026-11-18T09:00:00.000Z',
  updatedAt: '2026-11-18T10:01:00.000Z',
  revision: 4,
  statusHistory: [],
  labels: [],
})

const render = (value: Work) => renderToStaticMarkup(React.createElement(WorkRunSection, {
  api: { listWorkRuns: vi.fn().mockResolvedValue({ ok: true, value: value.runs }) } as unknown as WorkbenchRemote,
  work: value,
}))

describe('Work Run detail UI', () => {
  it('maps Run states and executor types to readable labels', () => {
    expect(runStatusLabel('timed_out')).toBe('执行超时')
    expect(runStatusLabel('interrupted')).toBe('已中断')
    expect(runExecutorLabel('test_engine')).toBe('自动化测试')
    expect(runExecutorLabel('agent')).toBe('Agent')
    expect(isRunActive('queued')).toBe(true)
    expect(isRunActive('running')).toBe(true)
    expect(isRunActive('succeeded')).toBe(false)
  })

  it('renders failed Run diagnostics, retry lineage, log references and test evidence', () => {
    const html = render(work([run()]))
    for (const label of ['执行历史', '执行失败', '第 2 次尝试', '自动化测试', '错误摘要', '断言失败', '退出码', '重试来源', '修复后重新执行', '日志引用', 'stdout.log', '执行证据', '自动化测试报告', 'Python Runtime', '状态时间线']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('有效测试未通过')
    expect(html).toContain('归档完整')
  })

  it('does not present a successful process exit as an effective test pass', () => {
    const passedProcess = run({ status: 'succeeded', endedAt: '2026-11-18T10:01:00.000Z', exitCode: 0, effectivePass: false, statusHistory: [{ eventId: '00000000-0000-4000-8000-000000000302', from: 'running', to: 'succeeded', reason: '执行器返回成功', changedBy: 'python_runtime', changedAt: '2026-11-18T10:01:00.000Z', revision: 3 }] })
    const html = render(work([passedProcess]))
    expect(html).toContain('执行成功')
    expect(html).toContain('有效测试未通过')
    expect(html).not.toContain('测试有效通过')
  })


  it('shares execution status tones and labels in the run summary and timeline, without treating process success as acceptance', () => {
    const passed = run({ status:'succeeded', exitCode:0, effectivePass:false,
      statusHistory:[{eventId:'evt-succeeded',from:'running',to:'succeeded',changedBy:'fixture',changedAt:'2026-12-25T00:00:00Z',revision:4}] })
    const html = render(work([passed]))
    expect(html.match(/twb-tone-blue">执行成功<\/span>/g)?.length).toBe(2)
    expect(html).not.toContain('twb-tone-green">执行成功</span>')
    expect(html).toContain('有效测试未通过')
    expect(render(work([run({status:'queued'})]))).toContain('twb-tone-amber">排队中</span>')
    expect(render(work([run({status:'future' as Run['status']})]))).toContain('twb-tone-gray">未知状态</span>')
  })
  it('searches loaded log lines without changing source order and filters common error markers', () => {
    const text = 'suite started\r\n订单已创建\r\nERROR payment assertion failed\r\nTraceback: timeout\r\nall done'
    expect(filterLogLines(text, '订单')).toEqual([{ line: '订单已创建', index: 1 }])
    expect(filterLogLines(text, '', true).map(item => item.index)).toEqual([2, 3])
    expect(filterLogLines(text, 'timeout', true)).toEqual([{ line: 'Traceback: timeout', index: 3 }])
  })

  it('redacts common credential patterns before rendering raw Task logs', () => {
    const safe = redactLogText('Authorization: Bearer abc123 password=hunter2 api_key: sk-test access_token=xyz')
    expect(safe).toContain('Authorization: Bearer [REDACTED]')
    expect(safe).toContain('password=[REDACTED]')
    expect(safe).toContain('api_key: [REDACTED]')
    expect(safe).toContain('access_token=[REDACTED]')
    expect(safe).not.toContain('hunter2')
    expect(safe).not.toContain('sk-test')
    expect(safe).not.toContain('xyz')
  })

  it('renders Context Manifest provenance, source freshness and permission decisions', () => {
    const withManifest = run({
      contextManifest: {
        contextId: '00000000-0000-4000-8000-000000000401',
        workId: '00000000-0000-4000-8000-000000000001',
        stepId: '00000000-0000-4000-8000-000000000002',
        runId: '00000000-0000-4000-8000-000000000101',
        assembledAt: '2026-11-18T10:00:00.000Z',
        policyRevision: 4, staleBehavior: 'confirm', state: 'requires_confirmation',
        items: [{
          itemId: '00000000-0000-4000-8000-000000000402',
          itemType: 'document', sourceId: 'docs/README.md',
          sourceLocator: 'project://demo/docs/README.md', sourceRevision: '101:13',
          checksum: 'b'.repeat(64), permissionDecision: 'allowed', freshness: 'stale',
          detailLevel: 'full', includedReason: 'Explicitly selected in Step inputRefs',
          metadata: { bytes: 13, truncated: false },
        }],
        missingRequired: [], warnings: ['上下文来源版本未知：source-1'], blockedReasons: [],
      },
    })
    const html = render(work([withManifest]))
    for (const label of ['执行上下文清单', '需要确认过期来源', '过期策略 人工确认', 'docs/README.md', '权限 allowed', '版本 stale', 'Locator: project://demo/docs/README.md', 'Revision: 101:13', 'SHA256:', 'bytes=13']) {
      expect(html).toContain(label)
    }
  })

  it('keeps empty Work execution history distinct from a failed history query', () => {
    const html = render(work([]))
    expect(html).toContain('尚无执行记录')
    expect(html).toContain('Agent 或测试引擎启动后')
  })
})
