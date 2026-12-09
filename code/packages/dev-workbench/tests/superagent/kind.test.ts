import { describe, expect, it } from 'vitest'
import { assertUpgradedWorkflow, FULL_STAGES, resolveWorkflowRoute } from '../../src/superagent/host/workflow-route.ts'
import { DEFAULT_PROJECT_POLICY, defaultPlan, stagesFor } from '../../src/superagent/host/service.ts'
import type { ProjectPolicy } from '../../src/superagent/shared/api.ts'

const policy: ProjectPolicy = { ...DEFAULT_PROJECT_POLICY, autonomy: 'confirm', maxAttempts: 3, revision: 0 }

describe('任务类型决定阶段模板', () => {
  it('新功能走完整六阶段', () => {
    expect(stagesFor('requirement')).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
  })

  it('缺陷修复跳需求与方案，保留审核与回归', () => {
    expect(stagesFor('bug')).toEqual(['analysis', 'development', 'testing', 'delivery'])
    expect(stagesFor('defect')).toEqual(stagesFor('bug'))
  })

  it('文档、调研、重构、配置各自裁剪阶段', () => {
    expect(stagesFor('research')).toEqual(['analysis'])
    expect(stagesFor('document')).toEqual(['analysis', 'requirements', 'delivery'])
    expect(stagesFor('refactor')).toEqual(['design', 'development', 'testing', 'delivery'])
    expect(stagesFor('config')).toEqual(['analysis', 'development', 'testing', 'delivery'])
  })

  it('工作入口的轻量类型只走必要阶段', () => {
    expect(stagesFor('change')).toEqual(['analysis'])
    expect(stagesFor('test-design')).toEqual(['analysis', 'testing'])
    expect(stagesFor('test-run')).toEqual(['analysis', 'testing'])
    expect(stagesFor('automation')).toEqual(['analysis', 'development', 'testing'])
    expect(stagesFor('feature')).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
  })

  it('未知类型退回完整流程，不静默跳过阶段', () => {
    expect(stagesFor('whatever')).toHaveLength(6)
  })

  it('默认计划在需求、开发与交付阶段各带一个独立审核步骤', () => {
    const plan = defaultPlan(stagesFor('requirement'), policy)
    const reviews = plan.filter(step => step.role === 'review')
    expect(reviews.map(step => step.stage)).toEqual(['requirements', 'development', 'delivery'])
    expect(reviews.every(step => step.status === 'PENDING')).toBe(true)
    expect(plan.every(step => step.status === 'PENDING')).toBe(true)
  })

  it('交付阶段的汇总审核固定审 integration，并依赖交付执行步骤', () => {
    const plan = defaultPlan(stagesFor('requirement'), policy)
    const review = plan.find(step => step.stage === 'delivery' && step.role === 'review')
    expect(review?.reviewTarget).toBe('integration')
    expect(review?.dependsOn).toEqual(['step-delivery'])
  })

  it('缺陷模板不生成需求审核步骤，但保留代码审核', () => {
    const plan = defaultPlan(stagesFor('bug'), policy)
    expect(plan.some(step => step.stage === 'requirements')).toBe(false)
    expect(plan.some(step => step.stage === 'development' && step.role === 'review')).toBe(true)
  })

  it('项目策略只决定审核派发时机，不删除独立审核步骤', () => {
    const manual = { ...policy, requirementReviewMode: 'manual' as const, codeReviewMode: 'manual' as const }
    const plan = defaultPlan(stagesFor('requirement'), manual)
    expect(plan.filter(step => step.role === 'review').map(step => step.stage)).toEqual(['requirements', 'development', 'delivery'])
    expect(plan).toHaveLength(stagesFor('requirement').length + 3)
  })

  it('测试与交付步骤带对应角色，失败时才能进入返工分支', () => {
    const plan = defaultPlan(stagesFor('requirement'), policy)
    expect(plan.find(step => step.stage === 'testing')?.role).toBe('test')
    expect(plan.find(step => step.stage === 'delivery')?.role).toBe('deliver')
    expect(plan.find(step => step.stage === 'development' && step.role !== 'review')?.role).toBe('execute')
  })
})

describe('workflow preview and Ticket routing', () => {
  it('explains small repair, feature, and conservative fallback without skipping delivery', () => {
    expect(resolveWorkflowRoute('bug')).toMatchObject({ level: 'quick-fix', stages: ['analysis', 'development', 'testing', 'delivery'], custom: false })
    expect(resolveWorkflowRoute('feature')).toMatchObject({ level: 'feature', stages: stagesFor('feature') })
    expect(resolveWorkflowRoute('unknown')).toMatchObject({ level: 'full-project', stages: stagesFor('requirement') })
  })

  it('shows the required analysis step for a custom or specialized route', () => {
    expect(resolveWorkflowRoute('ui-design').stages).toEqual(['analysis', 'design'])
    expect(resolveWorkflowRoute('bug', ['development', 'testing'])).toMatchObject({
      stages: ['analysis', 'development', 'testing'], custom: true,
    })
  })
})

describe('confirmed risk changes the workflow without changing permission', () => {
  it('raises high-risk fixes and features, rejects trim overrides and never escalates a read-only audit', () => {
    expect(resolveWorkflowRoute('bug', undefined, 'high')).toMatchObject({ level: 'full-project', riskUpgrade: true, stages: [...FULL_STAGES] })
    expect(resolveWorkflowRoute('feature', ['analysis', 'development'], 'high')).toMatchObject({ level: 'full-project', needsPlanConfirmation: true })
    expect(resolveWorkflowRoute('bug', undefined, 'medium').level).toBe('quick-fix')
    expect(resolveWorkflowRoute('technical-audit', undefined, 'high')).toMatchObject({ level: 'specialized', stages: ['analysis'] })
  })

  it('requires actual execute steps and a reviewer after each governed stage', () => {
    const route = resolveWorkflowRoute('bug', undefined, 'high')
    const stages = route.stages.map(name => ({ name, status: 'PENDING' as const }))
    const execute = route.stages.map(stage => ({ id: stage, title: stage, stage, agentId: '', instruction: 'execute', role: 'execute' as const }))
    expect(() => assertUpgradedWorkflow(execute.slice(1), stages)).toThrow('analysis')
    expect(() => assertUpgradedWorkflow(execute, stages)).toThrow('独立审核')
    const complete = execute.flatMap(step => ['requirements', 'development', 'delivery'].includes(step.stage)
      ? [step, { ...step, id: `${step.id}-review`, role: 'review' as const,
        reviewTarget: step.stage === 'delivery' ? 'integration' as const : undefined }]
      : [step])
    expect(() => assertUpgradedWorkflow(complete, stages)).not.toThrow()
  })
})
