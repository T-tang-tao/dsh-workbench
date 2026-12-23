import { describe, expect, it } from 'vitest'
import {
  STAGE_LABEL, STAGE_ORDER, STATUS_LABEL, TASK_KIND_LABEL, clock, duration, failureText, relativeTime, statusClass, statusPhrase, taskStatusPhrase, taskTypeLabel, time,
} from '../../src/superagent/client/labels.ts'
import type { TaskWorkflow } from '../../src/superagent/shared/api.ts'

describe('stage wording', () => {
  it('calls the design stage 方案 in one place', () => {
    expect(STAGE_LABEL.design).toBe('方案')
  })

  it('keeps the six stages in order without gaps', () => {
    expect(STAGE_ORDER).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
    expect(STAGE_ORDER.every(stage => Boolean(STAGE_LABEL[stage]))).toBe(true)
  })

  it('labels every ticket status', () => {
    expect(Object.keys(STATUS_LABEL)).toHaveLength(11)
    expect(STATUS_LABEL.REVIEW).toBe('待验收')
  })
})

describe('status colour', () => {
  it('maps lifecycle states to the four tones', () => {
    expect(statusClass('COMPLETED')).toBe('ok')
    expect(statusClass('PASS')).toBe('ok')
    expect(statusClass('FAILED')).toBe('bad')
    expect(statusClass('REVIEW')).toBe('warn')
    expect(statusClass('IN_PROGRESS')).toBe('active')
    expect(statusClass('whatever')).toBe('muted')
  })

  it('keeps the context states on the same scale', () => {
    expect(statusClass('complete')).toBe('ok')
    expect(statusClass('stale')).toBe('warn')
    expect(statusClass('missing')).toBe('bad')
  })
})

describe('status phrase', () => {
  it('speaks in the third person and names the stage', () => {
    expect(statusPhrase('REVIEW', '方案', 1)).toContain('方案')
    expect(statusPhrase('REVIEW', '方案', 1)).toContain('等你验收')
    expect(statusPhrase('IN_PROGRESS', '开发', 1)).toBe('执行 Agent 正在推进开发阶段')
  })

  it('does not label dispatch count as retries', () => {
    expect(statusPhrase('IN_PROGRESS', '开发', 2)).not.toContain('尝试')
    expect(statusPhrase('IN_PROGRESS', '开发', 1)).not.toContain('尝试')
  })

  it('has a phrase for every status', () => {
    for (const status of Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]) {
      expect(statusPhrase(status, '需求', 1).length).toBeGreaterThan(0)
    }
  })
})

describe('time formatting', () => {
  it('returns a dash for a missing value', () => {
    expect(time(undefined)).toBe('—')
    expect(clock(undefined)).toBe('—')
  })

  it('returns the raw value when it cannot be parsed', () => {
    expect(time('not-a-date')).toBe('not-a-date')
  })

  it('keeps the board clock to a time of day', () => {
    expect(clock('2026-11-04T08:05:09Z')).toMatch(/^\d{2}:\d{2}:\d{2}$/)
  })

  it('keeps the detail time to a full date', () => {
    expect(time('2026-11-04T08:05:09Z')).toContain('2026')
  })
})

describe('duration', () => {
  it('rounds to a human unit', () => {
    expect(duration(undefined)).toBe('—')
    expect(duration(500)).toBe('—')
    expect(duration(5_000)).toBe('5s')
    expect(duration(120_000)).toBe('2m')
    expect(duration(3_600_000)).toBe('1h')
    // 长失败耗时不能退化成 1921s 这类裸秒数。
    expect(duration(1_921_000)).toBe('32m')
  })
})

describe('failureText', () => {
  it('removes the Error prefix that old tickets stored', () => {
    expect(failureText('Error: 无法创建独立 Git 工作树')).toBe('无法创建独立 Git 工作树')
    expect(failureText('  启动失败：boom  ')).toBe('启动失败：boom')
    // 重试路径把 Error: 写在中途（重试启动失败：Error: ...），也要去掉。
    expect(failureText('重试启动失败：Error: 无法创建独立 Git 工作树')).toBe('重试启动失败：无法创建独立 Git 工作树')
    expect(failureText(undefined)).toBe('')
  })
})

describe('relativeTime', () => {
  const ago = (ms: number): string => new Date(Date.now() - ms).toISOString()

  it('刚发生说刚刚，一小时内说分钟', () => {
    expect(relativeTime(ago(5_000))).toBe('刚刚')
    expect(relativeTime(ago(12 * 60_000))).toBe('12 分钟前')
  })

  it('当天说小时，隔天回落到月-日', () => {
    expect(relativeTime(ago(3 * 3_600_000))).toBe('3 小时前')
    expect(relativeTime(ago(3 * 86_400_000))).toMatch(/^\d{2}\/\d{2}$/)
  })

  it('缺值给短横线，非法值原样返回', () => {
    expect(relativeTime(undefined)).toBe('—')
    expect(relativeTime('not-a-date')).toBe('not-a-date')
  })
})

describe('task type wording', () => {
  const task = (kind: string, stage: string, status = 'IN_PROGRESS'): TaskWorkflow =>
    ({ ticket: { kind, status, stage } }) as unknown as TaskWorkflow

  it('names the light kinds from the work entry instead of a generic development label', () => {
    expect(taskTypeLabel(task('test-design', 'testing'))).toBe('测试设计')
    expect(taskTypeLabel(task('change', 'analysis'))).toBe('变更分析')
    expect(taskTypeLabel(task('test-run', 'testing'))).toBe('测试执行')
    expect(taskTypeLabel(task('automation', 'development'))).toBe('自动化开发')
    expect(taskTypeLabel(task('automation', 'testing'))).toBe('自动化验证')
  })

  it('keeps the light kind name while under review', () => {
    expect(taskTypeLabel(task('test-design', 'testing', 'REVIEW'))).toBe('测试设计')
    expect(taskTypeLabel(task('test-design', 'analysis', 'REVIEW'))).toBe('测试设计')
    expect(taskTypeLabel(task('analysis', 'analysis', 'REVIEW'))).toBe('分析验收')
  })
})

describe('task kind wording', () => {
  it('covers every kind a work entry can hand off, so the draft card never shows the raw value', () => {
    for (const kind of ['requirement', 'test-design', 'change', 'automation', 'test-run', 'feature']) {
      expect(TASK_KIND_LABEL[kind], kind).toBeTruthy()
    }
    expect(TASK_KIND_LABEL['test-design']).toBe('测试设计')
    expect(TASK_KIND_LABEL.automation).toBe('自动化测试')
  })
})


it('names the actual running reviewer instead of calling it development', () => {
  const task = {
    ticket: { status: 'IN_PROGRESS', activeAssignmentId: 'audit', attempt: 6 },
    currentStageLabel: '开发',
    nodes: [{ attempts: [
      { assignmentId: 'producer', role: 'execute', status: 'PASSED' },
      { assignmentId: 'audit', role: 'review', status: 'RUNNING', roleLabel: '代码审核' },
    ] }],
  } as TaskWorkflow
  expect(taskStatusPhrase(task)).toBe('代码审核正在进行')
  expect(taskStatusPhrase({ ...task, ticket: { ...task.ticket, activeAssignmentId: 'producer' } })).not.toContain('代码审核')
})

it('distinguishes a planned testing step from a retry', () => {
  const task = {
    ticket: { status: 'IN_PROGRESS', activeStepId: 'T8', activeAssignmentId: 'test-worker', attempt: 8,
      plan: [{ id: 'T8', title: '自动化实现', status: 'RUNNING', stage: 'testing' }] },
    currentStageLabel: '测试',
    nodes: [{ attempts: [{ assignmentId: 'test-worker', role: 'execute', status: 'RUNNING' }] }],
  } as TaskWorkflow
  expect(taskStatusPhrase(task)).toBe('正在执行：自动化实现')
  const review = { ...task, ticket: { ...task.ticket, status: 'REVIEW' },
    nextAction: { kind: 'continue', label: '继续：运行并归档' } } as TaskWorkflow
  expect(taskStatusPhrase(review)).toBe('当前步骤已完成，等待继续')
})
