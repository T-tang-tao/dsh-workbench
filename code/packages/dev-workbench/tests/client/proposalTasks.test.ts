import { describe, expect, it } from 'vitest'
import { proposalTask } from '../../src/client/proposalTasks.js'

const base = { title: '拆分结算模块', description: '订单与结算耦合过深，需要独立模块承载' }

describe('proposal review task payload', () => {
  it('always routes to the requirement preset and marks proposal review', () => {
    const task = proposalTask({ ...base, kind: 'new-module' })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.proposal).toBe(true)
    expect(task.proposalKind).toBe('new-module')
    expect(task.objective).toContain('新增模块')
    expect(task.intent).toBe(base.description)
  })

  it('carries linked requirement and feedback ids into the payload and sources', () => {
    const task = proposalTask({ ...base, linkedRequirementIds: ['R-1'], linkedFeedbackIds: ['FB-1'] })
    expect(task.linkedRequirementIds).toEqual(['R-1'])
    expect(task.linkedFeedbackIds).toEqual(['FB-1'])
    expect(task.requirementIds).toEqual(['R-1'])
    expect(task.sources).toEqual(['反馈 FB-1'])
    expect(task.objective).toContain('需求 R-1')
  })

  it('requires a dialogue draft before persisting and forbids touching active requirements', () => {
    const expected = (proposalTask(base).expected || []).join(' ')
    expect(expected).toContain('第一轮只把方案草稿输出到对话')
    expect(expected).toContain('dsh_dev_create_proposal')
    expect(expected).toContain('status: draft')
    expect(expected).toContain('不修改 active 需求')
    expect(expected).toContain('覆盖率分母')
  })

  it('states the scope when nothing is linked', () => {
    expect(proposalTask(base).objective).toContain('未指定')
    expect(proposalTask(base).sources).toEqual([])
  })
})
