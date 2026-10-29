import { describe, expect, it } from 'vitest'
import { devTask } from '../../src/client/devTasks.js'

describe('development task payload', () => {
  it('routes task breakdown to the requirement preset without inventing a ledger', () => {
    const task = devTask({ proposals: ['PROP-1'], plans: ['PLAN-1'], analyses: [] })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.mode).toBe('create')
    expect(task.proposal).toBe(true)
    expect(task.objective).toContain('拆解开发任务')
    expect(task.expected).toHaveLength(5)
  })

  it('carries proposal ids as requirement scope and merges every source id', () => {
    const task = devTask({ proposals: ['PROP-1', 'PROP-2'], plans: ['PLAN-1'], analyses: ['IMPACT-1'] })
    expect(task.requirementIds).toEqual(['PROP-1', 'PROP-2'])
    expect(task.sources).toEqual(['PROP-1', 'PROP-2', 'PLAN-1', 'IMPACT-1'])
    expect(task.planId).toBe('PLAN-1')
    expect(task.analysisId).toBe('IMPACT-1')
    expect(task.objective).toContain('PROP-1、PROP-2')
    expect(task.objective).toContain('PLAN-1')
    expect(task.objective).toContain('IMPACT-1')
  })

  it('states the fallback scope and keeps an empty source list when nothing is selected', () => {
    const task = devTask({ proposals: [], plans: [], analyses: [] })
    expect(task.objective).toContain('当前项目方案与测试计划')
    expect(task.sources).toEqual([])
    expect(task.requirementIds).toBeUndefined()
    expect(task.planId).toBeUndefined()
  })

  it('asks for a confirmed draft and forbids touching active requirements or thresholds', () => {
    const expected = (devTask({ proposals: [], plans: [], analyses: [] }).expected || []).join(' ')
    expect(expected).toContain('确认后再落盘')
    expect(expected).toContain('不虚构需求或方案')
    expect(expected).toContain('不改 active 需求')
    expect(expected).toContain('不伪造用例')
  })
})
