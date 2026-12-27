import { describe, expect, it } from 'vitest'
import { ScenarioRegistry, defineScenario } from '../../src/scenarios/registry.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import type { ScenarioCompositionView } from '../../src/scenarios/composition.js'
import { AGENT_SEEDS, TEST_DEVELOPMENT_AGENT } from '../../src/superagent/host/agents.ts'
import { adaptDefaultCompositionPlan, resolveCompositionPreview, resolveCompositionRoute } from '../../src/superagent/host/composition-preview.ts'
import type { PlanStep, StageName } from '../../src/superagent/shared/api.ts'

function view(ids: string[]): ScenarioCompositionView {
  const result = scenarioRegistry.resolveEnabled(ids)
  return {
    workspaceRoot: 'workspace', projectId: 'project-a', workspaceRevision: 1, projectRevision: 2,
    workspaceRequestedIds: null, projectRequestedIds: ids, effectiveRequestedIds: ids,
    enabled: [...result.enabled], diagnostics: [...result.diagnostics], inherited: false,
    scenarioVersions: scenarioRegistry.list().filter(item => result.enabled.includes(item.id)).map(({ id, version }) => ({ id, version })),
  }
}
const step = (stage: StageName, agentId: string, extra: Partial<PlanStep> = {}): PlanStep => ({
  id: 'step-' + stage, title: stage, instruction: '', stage, agentId, role: 'execute', ...extra,
})
const plan = [
  step('analysis', 'agent-product'),
  step('development', 'agent-test-developer'),
  step('development', 'agent-code-reviewer', { id: 'review-development', role: 'review', dependsOn: ['step-development'] }),
  step('testing', 'agent-tester', { role: 'test' }),
]
const scopedAgents = [...AGENT_SEEDS, TEST_DEVELOPMENT_AGENT]
const target = { workspaceRoot: 'workspace', projectId: 'project-a' }

describe('composition-aware workflow preview', () => {
  it('covers all 64 enabled subsets without changing the required plan or dropping review', () => {
    const ids = scenarioRegistry.list().map(item => item.id)
    expect(ids).toHaveLength(6)
    for (let mask = 0; mask < (1 << ids.length); mask++) {
      const selected = ids.filter((_, i) => mask & (1 << i))
      const config = view(selected)
      const result = resolveCompositionPreview({ target, composition: config, kind: 'automation', plan, agents: scopedAgents })
      expect(result.config.enabled).toEqual(selected)
      expect(result.route.stages).toEqual(['analysis', 'development', 'testing'])
      expect(result.steps.map(item => item.step.id)).toEqual(plan.map(item => item.id))
      expect(result.steps.find(item => item.step.id === 'review-development')?.agentId).toBe('agent-code-reviewer')
      expect(result.expansionScenarioIds).toEqual(result.requiredScenarioIds.filter(id => !selected.includes(id)))
      expect(result.roles.map(item => item.agentId).sort()).toEqual(['agent-code-reviewer', 'agent-product', 'agent-test-developer', 'agent-tester'])
      expect(result.authorization).toBe('not-evaluated')
      expect(config.enabled).toEqual(selected)
    }
  })
  it('keeps public analysis with no professional scenario, and separates task-specific extensions', () => {
    const empty = view([])
    const analysis = resolveCompositionPreview({ target, composition: empty, kind: 'analysis', plan: [plan[0]], agents: scopedAgents })
    expect(analysis.requiredScenarioIds).toEqual([])
    expect(analysis.resolution).toBe('resolved')
    const result = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', plan, agents: scopedAgents })
    expect(result.primaryScenarioIds).toEqual(['testing'])
    expect(result.expansionScenarioIds).toEqual([])
    expect(result.resolution).toBe('resolved')
  })
  it('never substitutes an unrelated agent or a reviewer with a different preset', () => {
    const agents = scopedAgents.filter(agent => agent.agentId !== 'agent-test-developer').map(agent =>
      agent.agentId === 'agent-code-reviewer' ? { ...agent, preset: 'development-engineer' as const } : agent)
    const result = resolveCompositionPreview({ target, composition: view(scenarioRegistry.list().map(s => s.id)), kind: 'automation', plan, agents })
    expect(result.resolution).toBe('blocked')
    expect(result.steps.find(item => item.step.id === 'step-development')?.agentId).toBeUndefined()
    expect(result.steps.find(item => item.step.id === 'review-development')?.agentId).toBeUndefined()
    expect(result.diagnostics.map(item => item.code)).toContain('agent-unavailable')
  })
  it('keeps high-risk upgrade and entry provenance instead of shortening the route', () => {
    const route = resolveCompositionRoute({ kind: 'bug', risk: 'high', stages: ['analysis', 'development'] })
    expect(route.route.riskUpgrade).toBe(true)
    expect(route.route.needsPlanConfirmation).toBe(true)
    expect(route.route.stages).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
    const entry = resolveCompositionRoute({ entry: 'testing:automation-dev' })
    expect(entry.kind).toBe('automation')
    expect(entry.primaryScenarioIds).toEqual(['testing'])
    expect(resolveCompositionRoute({ entry: 'testing:requirement-design' }).diagnostics.map(item => item.code)).toContain('invalid-entry')
  })
  it('rejects a mismatched project scope and does not infer missing capability telemetry', () => {
    expect(() => resolveCompositionPreview({ target: { ...target, projectId: 'project-b' }, composition: view(['testing']), kind: 'automation', plan, agents: scopedAgents })).toThrow(/scope/i)
    const result = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', plan, agents: scopedAgents })
    expect(result.capabilities.filter(item => item.type === 'tool').every(item => item.availability === 'unknown')).toBe(true)
  })
  it('does not allow an ordinary preview to create or authorize technical audit', () => {
    const result = resolveCompositionPreview({ target, composition: view(['review']), kind: 'technical-audit', plan: [plan[0]], agents: scopedAgents })
    expect(result.resolution).toBe('blocked')
    expect(result.diagnostics.map(item => item.code)).toContain('technical-audit-only')
  })
})

describe('composition-aware generated plan defaults', () => {
  it('routes test design to case design without silently converting a formal run', () => {
    const original = [plan[0], plan[3]]
    const design = adaptDefaultCompositionPlan('test-design', original)
    expect(design[1]).toMatchObject({ stage: 'testing', title: '设计功能用例', agentId: 'agent-tester', role: 'execute' })
    expect(design[1].instruction).toContain('不启动正式测试')
    expect(adaptDefaultCompositionPlan('test-run', original)[1]).toEqual(original[1])
    expect(original[1].role).toBe('test')
  })
  it('selects the dedicated UI/UX engineer for a UI design task without mutating the legacy default plan', () => {
    const original = [step('analysis', 'agent-product'), step('design', 'agent-architect')]
    const resolved = adaptDefaultCompositionPlan('ui-design', original)
    expect(resolved.map(item => item.agentId)).toEqual(['agent-product', 'agent-uiux'])
    expect(original[1].agentId).toBe('agent-architect')
    const result = resolveCompositionPreview({ target, composition: view(['ui-design']), kind: 'ui-design', plan: resolved, agents: scopedAgents })
    expect(result.resolution).toBe('resolved')
    expect(result.roles.find(item => item.agentId === 'agent-uiux')?.reasons).toContain('conditional-ui')
  })
  it('keeps unrelated generated plans and all reviewer identities and dependencies intact', () => {
    const result = adaptDefaultCompositionPlan('feature', plan)
    expect(result).toEqual(plan)
    expect(result).not.toBe(plan)
    expect(result[2].dependsOn).not.toBe(plan[2].dependsOn)
  })
})

describe('business scope is independent of workflow stage and shared roles', () => {
  it.each([
    ['requirements', 'requirement'],
    ['ui-design', 'ui-design'],
    ['development', 'feature'],
    ['testing', 'test-design'],
    ['review', 'change'],
    ['release', 'release-plan'],
  ])('resolves the %s entry to its professional default %s', (entry, kind) => {
    const result = resolveCompositionRoute({ entry })
    expect(result.kind).toBe(kind)
    expect(result.primaryScenarioIds).toEqual([entry])
    expect(result.diagnostics).toEqual([])
  })

  it('uses the requirement launch scope without changing shared or alternate workflow routes', () => {
    expect(resolveCompositionRoute({ entry: 'requirements' }).route.stages).toEqual(['analysis', 'requirements'])
    expect(resolveCompositionRoute({ entry: 'requirements', kind: 'requirement' }).route.stages).toEqual(['analysis', 'requirements'])
    expect(resolveCompositionRoute({ entry: 'requirements', kind: 'document' }).route.stages).toEqual(['analysis', 'requirements', 'delivery'])
    expect(resolveCompositionRoute({ entry: 'requirements', stages: ['analysis'] }).route.stages).toEqual(['analysis'])
    expect(resolveCompositionRoute({ kind: 'requirement' }).route.stages).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
  })

  it('assigns the release plan to an available development specialist without adding an execution stage', () => {
    const adapted = adaptDefaultCompositionPlan('release-plan', [step('analysis', 'agent-product')])
    expect(adapted.map(item => item.agentId)).toEqual(['agent-developer'])
    const resolved = resolveCompositionPreview({
      target, kind: 'release-plan', entry: 'release', composition: view(['release']), plan: adapted, agents: scopedAgents,
    })
    expect(resolved.route.stages).toEqual(['analysis'])
    expect(resolved.roles).toMatchObject([{ agentId: 'agent-developer', preset: 'development-engineer', reasons: ['primary'] }])
    const disabled = scopedAgents.map(agent => agent.agentId === 'agent-developer' ? { ...agent, enabled: false } : agent)
    expect(resolveCompositionPreview({
      target, kind: 'release-plan', entry: 'release', composition: view(['release']), plan: adapted, agents: disabled,
    }).diagnostics.map(item => item.code)).toContain('agent-unavailable')
  })

  it('separates release planning, product defect repair, and testing provenance', () => {
    expect(resolveCompositionRoute({ kind: 'release-plan' }).route.stages).toEqual(['analysis'])
    expect(resolveCompositionRoute({ kind: 'release-plan' }).primaryScenarioIds).toEqual(['release'])
    expect(resolveCompositionRoute({ kind: 'feature' }).primaryScenarioIds).toEqual(['development'])
    const repair = resolveCompositionRoute({ kind: 'defect', sourceType: 'defect' })
    expect(repair.primaryScenarioIds).toEqual(['development'])
    expect(repair.sourceScenarioIds).toEqual(['testing'])
    expect(resolveCompositionRoute({ entry: 'testing', kind: 'feature' }).diagnostics.map(item => item.code)).toContain('entry-kind-mismatch')
    expect(resolveCompositionRoute({ entry: 'release', kind: 'feature' }).diagnostics.map(item => item.code)).toContain('entry-kind-mismatch')
  })

  it('uses a professional entry card route unless the caller supplied explicit stages', () => {
    const entry = 'requirements:requirement-design'
    expect(resolveCompositionRoute({ entry }).route.stages).toEqual(['analysis', 'requirements'])
    expect(resolveCompositionRoute({ entry, stages: ['analysis', 'requirements', 'delivery'] }).route.stages).toEqual(['analysis', 'requirements', 'delivery'])
  })

  it('keeps test automation in testing even when its input is a product requirement', () => {
    const result = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', entry: 'testing:automation-dev', sourceType: 'requirement', plan, agents: scopedAgents })
    expect(result.primaryScenarioIds).toEqual(['testing'])
    expect(result.sourceScenarioIds).toEqual(['requirements'])
    expect(result.requiredScenarioIds).toEqual(['testing'])
    expect(result.expansionScenarioIds).toEqual([])
    expect(result.steps.every(item => item.scenarioIds.includes('testing'))).toBe(true)
    expect(result.roles.find(item => item.agentId === TEST_DEVELOPMENT_AGENT.agentId)?.reasons).toEqual(['primary'])
    expect(result.capabilities.some(item => item.id === 'skill.test-workflow')).toBe(true)
    expect(result.capabilities.some(item => item.id === 'dsh_dev_create_proposal')).toBe(false)
  })
  it('uses a test development role and rejects product development defaults for test scripts', () => {
    const legacy = [step('analysis', 'agent-product'), step('development', 'agent-developer'), plan[2], plan[3]]
    const adapted = adaptDefaultCompositionPlan('automation', legacy)
    expect(adapted.map(item => item.agentId)).toEqual(['agent-tester', 'agent-test-developer', 'agent-code-reviewer', 'agent-tester'])
    expect(legacy[1].agentId).toBe('agent-developer')
    const invalid = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', plan: legacy, agents: scopedAgents })
    expect(invalid.resolution).toBe('blocked')
    expect(invalid.diagnostics.map(item => item.code)).toContain('test-development-role-mismatch')
  })
  it('only extends a scenario for an explicitly scoped step, not because a reviewer participates', () => {
    const crossPlan = [...plan, step('development', 'agent-developer', { id: 'product-fix' })]
    const result = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', plan: crossPlan, agents: scopedAgents, stepScenarioIds: { 'product-fix': 'development' } })
    expect(result.expansionScenarioIds).toEqual(['development'])
    expect(result.resolution).toBe('needs-confirmation')
    expect(result.steps.find(item => item.step.id === 'review-development')?.scenarioIds).toEqual(['testing'])
  })
  it('does not silently activate the proposed role in the legacy agent registry', () => {
    const result = resolveCompositionPreview({ target, composition: view(['testing']), kind: 'automation', plan, agents: AGENT_SEEDS })
    expect(result.resolution).toBe('blocked')
    expect(result.steps.find(item => item.step.id === 'step-development')?.agentId).toBeUndefined()
  })
})

describe('scenario contribution contract', () => {
  it('routes a seventh scenario and a new card from registration without changing the shared workflow map', () => {
    const base = scenarioRegistry.get('testing')!
    const card = { ...scenarioRegistry.taskEntry('testing', 'test-design')!, id: 'compat-check' }
    const extension = defineScenario({
      id: 'compat', version: 1, label: '兼容', description: '兼容检查', entry: 'compat-page',
      navigation: [{ ...base.navigation![0], id: 'compat-page' }],
      sourceAssets: ['compat_result'], dependencies: ['testing'],
      capabilities: { ...base.capabilities!, entryCards: [card.id] },
      taskEntries: [{ order: 1, card }], launch: base.launch,
    })
    const registry = new ScenarioRegistry([...scenarioRegistry.list(), extension])
    expect(registry.ownerOf('compat-page')?.id).toBe('compat')
    expect(registry.resolveEnabled(['compat']).enabled).toEqual([])
    expect(registry.resolveEnabled(['compat', 'testing']).enabled).toEqual(['testing', 'compat'])
    const route = resolveCompositionRoute({ entry: 'compat:compat-check', sourceType: 'compat_result' }, registry)
    expect(route).toMatchObject({ kind: 'test-design', primaryScenarioIds: ['compat'], sourceScenarioIds: ['compat'],
      suggestedStages: ['analysis', 'testing'], expected: card.expected })
    for (const entry of ['compat:', 'testing:compat-check', 'compat:compat-check:extra']) {
      expect(resolveCompositionRoute({ entry }, registry).diagnostics)
        .toContainEqual(expect.objectContaining({ code: 'invalid-entry', severity: 'block' }))
    }
  })
})
