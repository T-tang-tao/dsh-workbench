import { scenarioRegistry } from '../../scenarios/builtins.js'
import type { ScenarioCompositionView } from '../../scenarios/composition.js'
import type { ScenarioRegistry } from '../../scenarios/registry.js'
import type { CapabilityView, PlanStep, StageName, WorkflowRisk } from '../shared/api.ts'
import type { AgentRecord } from './schema.ts'
import { REVIEWER_AGENT, REVIEWER_PRESET, TEST_DEVELOPMENT_AGENT, stepReviewTarget } from './agents.ts'
import { assertPlanDependencies } from './plan.ts'
import { isProfessionalReviewEntry, isProfessionalReviewStep } from './scenario-review.ts'
import { assertUpgradedWorkflow, FULL_STAGES, resolveWorkflowRoute } from './workflow-route.ts'

/** Read-only projection of the existing Host route and prepared plan. Never a dispatch or permission grant. */
export const COMPOSITION_RESOLVER_VERSION = 1

export interface CompositionDiagnostic {
  code: string
  severity: 'block' | 'confirm' | 'info'
  message: string
  stepId?: string
}

export interface CompositionRouteInput {
  kind?: string
  entry?: string
  sourceType?: string
  risk?: WorkflowRisk
  stages?: readonly StageName[]
}

export interface CompositionPreviewInput extends CompositionRouteInput {
  target: { workspaceRoot: string; projectId: string }
  composition: ScenarioCompositionView
  /** Normalized Host plan after imported stages and existing review policy have been applied. */
  plan: readonly PlanStep[]
  completedStages?: readonly StageName[]
  agents: readonly AgentRecord[]
  catalog?: readonly CapabilityView[]
  /** Explicit business scope per prepared step, validated by Host before confirmation. Never inferred from StageName. */
  stepScenarioIds?: Readonly<Record<string, string>>
}

type RoleReason = 'primary' | 'shared' | 'conditional-ui' | 'mandatory-review'
type CapabilityType = 'preset' | 'skill' | 'prompt' | 'tool'
export interface CapabilityReference {
  id: string
  type: CapabilityType
  scenarioIds: string[]
  availability: 'available' | 'unavailable' | 'unknown' | 'missing'
  health: CapabilityView['health']
  /** Metadata references only; the execution policy decides access. */
  authorization: 'not-evaluated'
}

function diagnostic(code: string, severity: CompositionDiagnostic['severity'], message: string, stepId?: string): CompositionDiagnostic {
  return { code, severity, message, ...(stepId ? { stepId } : {}) }
}

function orderedIds(registry: ScenarioRegistry, ids: Iterable<string>): string[] {
  const values = new Set(ids)
  return registry.list().filter(item => values.has(item.id)).map(item => item.id)
}

/** Entry cards describe intent, not a replacement workflow; explicit Host stages retain precedence. */
export function resolveCompositionRoute(input: CompositionRouteInput, registry: ScenarioRegistry = scenarioRegistry) {
  const diagnostics: CompositionDiagnostic[] = []
  const primary = new Set<string>()
  let entryKind: string | undefined
  let entryKinds: readonly string[] | undefined
  let suggestedStages: readonly string[] = []
  let expected: readonly string[] = []
  if (input.entry) {
    const [scenarioId, cardId, ...extra] = input.entry.split(':')
    const scenario = registry.get(scenarioId)
    const card = cardId ? registry.taskEntry(scenarioId, cardId) : undefined
    if (!scenario || extra.length || (input.entry.includes(':') && !card)) {
      diagnostics.push(diagnostic('invalid-entry', 'block', '场景入口不存在或不属于指定场景。'))
    } else {
      primary.add(scenario.id)
      entryKind = card?.kind ?? scenario.launch?.defaultWorkflowKind
      entryKinds = card ? [card.kind] : scenario.capabilities?.workflowKinds
      suggestedStages = card?.stages ?? scenario.launch?.defaultStages ?? []
      expected = card?.expected ?? scenario.launch?.expected ?? []
    }
  }
  const source = input.sourceType ? registry.ownerOfAsset(input.sourceType) : undefined
  // Source ownership is provenance, not a request to perform work in another scenario.
  const sourceScenarioIds = source ? [source.id] : []
  const kind = input.kind?.trim() || entryKind || 'requirement'
  if (entryKinds && !entryKinds.includes(kind)) {
    diagnostics.push(diagnostic('entry-kind-mismatch', 'block', '任务类型与场景入口不一致，请重新选择入口。'))
  }
  if (!primary.size) {
    for (const scenario of registry.list()) {
      if (scenario.capabilities?.workflowKinds.includes(kind)) primary.add(scenario.id)
    }
  }
  if (primary.size > 1) diagnostics.push(diagnostic('ambiguous-scenario', 'confirm', '任务类型对应多个业务场景；需确认具体工作对象与步骤归属。'))
  const initialStages = kind === entryKind ? suggestedStages : []
  const stages = input.stages ?? initialStages
  const isStage = (stage: string): stage is StageName => FULL_STAGES.some(value => value === stage)
  if (!stages.every(isStage) || new Set(stages).size !== stages.length) {
    diagnostics.push(diagnostic('invalid-stages', 'block', '阶段名称无效或重复。'))
  }
  const route = resolveWorkflowRoute(kind, stages.every(isStage) ? stages : undefined, input.risk)
  if (route.needsPlanConfirmation) diagnostics.push(diagnostic('risk-upgrade', 'confirm', route.reason))
  // The dedicated technical-audit service has separate human scope confirmation. This path cannot authorize it.
  if (kind === 'technical-audit') diagnostics.push(diagnostic('technical-audit-only', 'block', '技术审计必须使用现有用户直接确认范围的专用入口。'))
  return { kind, route, primaryScenarioIds: orderedIds(registry, primary), sourceScenarioIds, suggestedStages: [...initialStages], expected: [...expected], diagnostics }
}

/**
 * Adapt only a newly generated default plan, never an explicitly supplied or historical plan.
 * Dedicated UI-design work uses the existing UI/UX preset via its stable Agent ID.
 * Conditional UI nodes from the confirmed Host plan are preserved by the preview below.
 */
export function adaptDefaultCompositionPlan(kind: string, plan: readonly PlanStep[], stepScenarioIds?: Readonly<Record<string, string>>, entry?: string): PlanStep[] {
  return plan.map(step => ({
    ...step,
    ...(step.dependsOn ? { dependsOn: [...step.dependsOn] } : {}),
    ...(step.role === 'review' ? {}
      : isProfessionalReviewEntry(entry, kind) && step.stage === 'analysis' && (!stepScenarioIds?.[step.id] || stepScenarioIds[step.id] === 'review')
        ? { agentId: REVIEWER_AGENT.code, role: 'review' as const, reviewTarget: 'code' as const,
            title: '独立代码审核', instruction: '使用只读 Git 查看已提交的变更，审核并提交 Git 状态返回的 reviewCommit。' }
      : kind === 'test-design' && step.stage === 'testing'
        ? { agentId: 'agent-tester', role: 'execute' as const, title: '设计功能用例',
            instruction: '依据已确认需求和产品文档设计可评审的功能用例，给出风险和覆盖缺口；仅使用只读证据，不启动正式测试。' }
      : kind === 'ui-design' && step.stage === 'design' && step.agentId === 'agent-architect'
        ? { agentId: 'agent-uiux' }
        : kind === 'release-plan' && step.stage === 'analysis' && step.agentId === 'agent-product'
          ? { agentId: 'agent-developer' }
          : ['automation', 'test-design', 'test-run'].includes(kind) && step.stage === 'analysis' && step.agentId === 'agent-product'
            ? { agentId: 'agent-tester' }
            : kind === 'automation' && step.stage === 'development' && step.agentId === 'agent-developer'
              && (stepScenarioIds?.[step.id] ?? 'testing') === 'testing'
              ? { agentId: TEST_DEVELOPMENT_AGENT.agentId }
              : {}),
  }))
}

/** Match the prepared step exactly. Legacy pickAgent/pickAgentForStep remain untouched. */
export function strictStepAgent(agents: readonly AgentRecord[], step: PlanStep): AgentRecord | undefined {
  const candidate = agents.find(item => item.agentId === step.agentId && item.enabled && item.assignable)
  if (!candidate) return undefined
  if (step.role !== 'review') return candidate
  const target = stepReviewTarget(step)
  return candidate.agentId === REVIEWER_AGENT[target] && candidate.preset === REVIEWER_PRESET[target === 'requirement' ? 'requirement' : 'code']
    ? candidate : undefined
}

function capabilityReferences(registry: ScenarioRegistry, scenarioIds: readonly string[], catalog?: readonly CapabilityView[]): CapabilityReference[] {
  const references = new Map<string, CapabilityReference>()
  const reported = new Map((catalog ?? []).map(item => [item.capabilityId, item]))
  const types = [['presets', 'preset'], ['skills', 'skill'], ['prompts', 'prompt'], ['tools', 'tool']] as const
  for (const scenarioId of scenarioIds) {
    const capabilities = registry.get(scenarioId)?.capabilities
    if (!capabilities) continue
    for (const [field, type] of types) {
      for (const id of capabilities[field]) {
        const key = type + ':' + id
        const existing = references.get(key)
        if (existing) { existing.scenarioIds.push(scenarioId); continue }
        const actual = reported.get(key)
        references.set(key, {
          id, type, scenarioIds: [scenarioId],
          availability: actual?.availability ?? (type === 'tool' && catalog !== undefined ? 'missing' : 'unknown'),
          health: actual?.health ?? 'unknown',
          authorization: 'not-evaluated',
        })
      }
    }
  }
  return [...references.values()]
}

/**
 * Use the same prepared Host plan for preview and future createTicket integration.
 * Never truncate a route because its UI/scene is hidden. Extensions require explicit confirmation.
 * No persisted configuration, Agent records, plan, Ticket state, or permissions are mutated.
 */
export function resolveCompositionPreview(input: CompositionPreviewInput, registry: ScenarioRegistry = scenarioRegistry) {
  const config = input.composition
  if (!input.target.projectId || !input.target.workspaceRoot || config.projectId !== input.target.projectId || config.workspaceRoot !== input.target.workspaceRoot) {
    throw new Error('Scenario composition scope mismatch')
  }
  const resolved = resolveCompositionRoute(input, registry)
  const diagnostics = [...resolved.diagnostics]
  const enabled = new Set(config.enabled)
  const required = new Set(resolved.primaryScenarioIds)
  const primary = new Set(resolved.primaryScenarioIds)
  const complete = new Set(input.completedStages ?? [])
  const activeStages = resolved.route.stages.filter(stage => !complete.has(stage))
  const configResolution = registry.resolveEnabled(config.effectiveRequestedIds)
  if (JSON.stringify(configResolution.enabled) !== JSON.stringify(config.enabled)
    || config.enabled.some(id => config.scenarioVersions.find(item => item.id === id)?.version !== registry.get(id)?.version)) {
    diagnostics.push(diagnostic('stale-composition', 'block', '场景配置或登记版本已变化，必须重新读取。'))
  }
  for (const message of config.diagnostics) diagnostics.push(diagnostic('composition-diagnostic', 'info', message))

  // Check the plan using the same dependency/high-risk checks as the existing creation path.
  try {
    assertPlanDependencies(input.plan, resolved.route.stages)
    if (resolved.route.riskUpgrade) {
      assertUpgradedWorkflow(input.plan, resolved.route.stages.map(name => ({ name, status: complete.has(name) ? 'PASSED' : 'PENDING' })))
    }
  } catch (error) {
    diagnostics.push(diagnostic('invalid-plan', 'block', error instanceof Error ? error.message : String(error)))
  }
  const professionalReview = isProfessionalReviewEntry(input.entry, resolved.kind)
  for (const stage of activeStages) {
    if (!input.plan.some(step => step.stage === stage && (step.role !== 'review'
      || (professionalReview && isProfessionalReviewStep(step))))) {
      diagnostics.push(diagnostic('missing-stage-step', 'block', '缺少阶段执行步骤：' + stage))
    }
    if ((stage === 'requirements' || stage === 'development') && !input.plan.some(step => step.stage === stage && step.role === 'review')) {
      diagnostics.push(diagnostic('missing-review', 'block', '缺少原有独立审核步骤：' + stage))
    }
  }
  if (professionalReview && activeStages.includes('analysis') && !input.plan.some(step =>
    isProfessionalReviewStep(step) && (input.stepScenarioIds?.[step.id] ?? 'review') === 'review')) {
    diagnostics.push(diagnostic('missing-professional-review-step', 'block', '独立审核必须包含场景所属的固定代码 Reviewer。'))
  }

  const planIds = new Set(input.plan.map(step => step.id))
  for (const [stepId, sceneId] of Object.entries(input.stepScenarioIds ?? {})) {
    if (!planIds.has(stepId) || !registry.get(sceneId)) diagnostics.push(diagnostic('invalid-step-scenario', 'block', '步骤业务场景无效：' + sceneId, stepId))
  }
  const roles = new Map<string, { agentId: string; preset: string; stepIds: string[]; scenarioIds: string[]; reasons: RoleReason[] }>()
  const steps = input.plan.map((original, index) => {
    const step = { ...original, ...(original.dependsOn ? { dependsOn: [...original.dependsOn] } : {}) }
    if (!resolved.route.stages.includes(step.stage)) diagnostics.push(diagnostic('step-outside-route', 'block', '计划步骤不在当前路由阶段内。', step.id))
    const explicitScene = input.stepScenarioIds && Object.hasOwn(input.stepScenarioIds, step.id) ? input.stepScenarioIds[step.id] : undefined
    const owners = orderedIds(registry, explicitScene ? [explicitScene] : resolved.primaryScenarioIds)
    if (explicitScene && registry.get(explicitScene)) required.add(explicitScene)
    if (professionalReview && owners.includes('review') && !isProfessionalReviewStep(step)) {
      diagnostics.push(diagnostic('invalid-professional-review-step', 'block', '审核场景步骤必须由固定代码 Reviewer 在分析阶段只读执行；其他业务步骤请明确场景。', step.id))
    }
    if (!explicitScene && resolved.primaryScenarioIds.length > 1) {
      diagnostics.push(diagnostic('step-scenario-unconfirmed', 'confirm', '多个业务场景的计划需明确每个步骤的工作对象。', step.id))
    }
    const testDevelopment = resolved.kind === 'automation' && owners.includes('testing') && step.stage === 'development' && step.role !== 'review'
    const usesTestDeveloper = testDevelopment && step.agentId === TEST_DEVELOPMENT_AGENT.agentId
    if (usesTestDeveloper && !input.plan.slice(index + 1).some(item =>
      item.stage === 'development' && item.role === 'review' && stepReviewTarget(item) === 'code')) {
      diagnostics.push(diagnostic('missing-test-asset-review', 'block', '测试自动化开发后需要独立审核测试资产。', step.id))
    }
    if (testDevelopment && !usesTestDeveloper) {
      diagnostics.push(diagnostic('test-development-role-mismatch', 'block', '测试自动化开发须使用测试开发角色；产品开发必须作为明确独立的业务步骤。', step.id))
    }
    if (step.agentId === TEST_DEVELOPMENT_AGENT.agentId && !usesTestDeveloper) {
      diagnostics.push(diagnostic('test-development-scope-mismatch', 'block', '测试开发角色仅可用于测试自动化步骤。', step.id))
    }
    const reason: RoleReason = step.role === 'review' ? 'mandatory-review'
      : step.stage === 'design' && step.agentId === 'agent-uiux' ? 'conditional-ui'
      : (usesTestDeveloper && primary.has('testing')) || owners.some(id => primary.has(id) && registry.get(id)?.agents?.includes(step.agentId)) ? 'primary' : 'shared'
    const agent = strictStepAgent(input.agents, step)
    if (!agent) diagnostics.push(diagnostic('agent-unavailable', 'block', '所需 Agent 不存在、未启用、不可派发或审核身份不匹配：' + step.agentId, step.id))
    else {
      let role = roles.get(agent.agentId)
      if (!role) {
        role = { agentId: agent.agentId, preset: agent.preset, stepIds: [], scenarioIds: [], reasons: [] }
        roles.set(agent.agentId, role)
      }
      role.stepIds.push(step.id)
      role.scenarioIds = orderedIds(registry, [...role.scenarioIds, ...owners])
      if (!role.reasons.includes(reason)) role.reasons.push(reason)
    }
    return { step, requestedAgentId: step.agentId, agentId: agent?.agentId, preset: agent?.preset, scenarioIds: owners, reason }
  })
  // Registry dependencies are part of the expected composition, not silently enabled.
  const addDependencies = (id: string): void => {
    for (const dependency of registry.get(id)?.dependencies ?? []) {
      if (!required.has(dependency)) { required.add(dependency); addDependencies(dependency) }
    }
  }
  for (const id of required) addDependencies(id)
  const requiredScenarioIds = orderedIds(registry, required)
  const expansionScenarioIds = requiredScenarioIds.filter(id => !enabled.has(id))
  if (expansionScenarioIds.length) diagnostics.push(diagnostic('scenario-expansion', 'confirm', '本任务需要额外场景：' + expansionScenarioIds.join('、') + '；不自动修改项目组合。'))
  if (requiredScenarioIds.some(id => !primary.has(id) && Object.values(input.stepScenarioIds ?? {}).includes(id))) {
    diagnostics.push(diagnostic('cross-scenario', 'confirm', '请确认计划中明确标注的跨场景工作。'))
  }
  const capabilities = capabilityReferences(registry, requiredScenarioIds, input.catalog)
  for (const capability of capabilities) {
    if (capability.availability === 'missing' || capability.availability === 'unavailable' || capability.health === 'unhealthy') {
      diagnostics.push(diagnostic('capability-reference-unavailable', 'info', '声明能力未登记或不可用：' + capability.id + '；具体步骤授权与运行条件由原 Host 门禁核验。'))
    }
  }
  const resolution: 'blocked' | 'needs-confirmation' | 'resolved' = diagnostics.some(item => item.severity === 'block') ? 'blocked'
    : diagnostics.some(item => item.severity === 'confirm') ? 'needs-confirmation' : 'resolved'
  return {
    resolverVersion: COMPOSITION_RESOLVER_VERSION,
    config: {
      workspaceRoot: config.workspaceRoot, projectId: config.projectId,
      workspaceRevision: config.workspaceRevision, projectRevision: config.projectRevision,
      enabled: [...config.enabled], scenarioVersions: config.scenarioVersions.map(item => ({ ...item })),
    },
    kind: resolved.kind, route: resolved.route, suggestedStages: resolved.suggestedStages,
    expected: resolved.expected, primaryScenarioIds: resolved.primaryScenarioIds, sourceScenarioIds: resolved.sourceScenarioIds,
    requiredScenarioIds, expansionScenarioIds, steps, roles: [...roles.values()], capabilities, diagnostics,
    resolution, authorization: 'not-evaluated' as const,
  }
}
