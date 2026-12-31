import type { AgentView, Autonomy, ProjectPolicy } from '../shared/api.ts'

/**
 * 项目策略的共享词表与纯函数。
 *
 * 看板「团队运行设置」弹窗（`BoardPanel.PolicyDialog`）与工作台「Agent 中心 · 团队与规则」
 * 页面共用这一份：字段清单、选项标签、脏检查、保存载荷（含 `expectedRevision`）都只在这里定义。
 * 两个表单的字段集合由同一批常量驱动，新增/删除字段只改一处，避免出现第二套口径。
 */

export type PolicyFlag = {
  [K in keyof ProjectPolicy]-?: Exclude<ProjectPolicy[K], undefined> extends boolean ? K : never
}[keyof ProjectPolicy]
export type PolicyNumber = {
  [K in keyof ProjectPolicy]-?: Exclude<ProjectPolicy[K], undefined> extends number ? K : never
}[keyof ProjectPolicy]
export type PolicyReviewModeKey = 'requirementReviewMode' | 'codeReviewMode'

/** 可写字段；`revision` 是乐观并发版本，只能由 Host 递增，不进入保存载荷。 */
const POLICY_FIELDS = [
  'autonomy', 'requirementReviewMode', 'codeReviewMode', 'autoTesting', 'autoRetry', 'autoCommit',
  'autoPush', 'autoMerge', 'requireRequirementConfirmation', 'requireFinalAcceptance', 'reviewerDistinctModel',
  'maxAttempts', 'maxReviewRetries', 'maxTestRetries', 'timeoutMinutes',
] as const satisfies readonly Exclude<keyof ProjectPolicy, 'revision'>[]

export const POLICY_REVIEW_MODES: { key: PolicyReviewModeKey; label: string; agentId: string; preset: string }[] = [
  { key: 'requirementReviewMode', label: '需求独立审核', agentId: 'agent-requirement-reviewer', preset: 'requirement-reviewer' },
  { key: 'codeReviewMode', label: '代码独立审核', agentId: 'agent-code-reviewer', preset: 'code-reviewer' },
]

export const REVIEW_MODE_OPTIONS: { value: ProjectPolicy['requirementReviewMode']; label: string; hint: string }[] = [
  { value: 'automatic', label: '自动派发', hint: '执行完成后立即派发给固定 Reviewer' },
  { value: 'manual', label: '人工启动', hint: '停在审核节点，等你点「启动独立审核」' },
]

export const POLICY_FLAGS: { key: PolicyFlag; label: string; hint: string }[] = [
  { key: 'autoTesting', label: '自动进入测试', hint: '开发和审核完成后自动切换到测试阶段，不代替正式测试运行' },
  { key: 'autoRetry', label: '失败自动重试', hint: '执行方失败时换会话重试，达到上限才停下' },
  { key: 'requireRequirementConfirmation', label: '需求需人工确认', hint: '需求审核通过后仍等待你确认再进入开发' },
  { key: 'requireFinalAcceptance', label: '交付需人工验收', hint: '全部阶段完成后等待你最终验收' },
  { key: 'reviewerDistinctModel', label: '审核与执行模型去同源', hint: '开启后要求独立审核与执行使用不同底层模型，同源或无法核验时门禁不放行' },
]

export const POLICY_DELIVERY_FLAGS: { key: PolicyFlag; label: string; hint: string }[] = [
  { key: 'autoCommit', label: '允许任务分支内提交', hint: '只在任务分支内提交，不推送、不合并；实际命令仍受权限与审批约束' },
]

export const POLICY_NUMBERS: { key: PolicyNumber; label: string; min: number; max: number; hint: string }[] = [
  { key: 'maxAttempts', label: '单步骤尝试上限', min: 1, max: 20, hint: '包含首次执行；不同步骤独立计数' },
  { key: 'maxReviewRetries', label: '审核返工上限', min: 1, max: 20, hint: '审核退回后最多返工次数' },
  { key: 'maxTestRetries', label: '测试重试上限', min: 1, max: 20, hint: '测试失败后最多重试次数' },
  { key: 'timeoutMinutes', label: '会话超时（分钟）', min: 1, max: 1440, hint: '到期终止会话并释放 Worker 槽位' },
]

export const AUTONOMY_OPTIONS: { value: Autonomy; label: string; hint: string }[] = [
  { value: 'manual', label: '手动', hint: '每一步都由你在会话或看板中发起' },
  { value: 'confirm', label: '确认', hint: '等待人工推进，关键动作由你发起' },
  { value: 'auto', label: '自动', hint: '验收通过后自动推进；人工门禁仍优先' },
]

export const RUNTIME_STATUS_LABEL: Record<AgentView['runtimeStatus'], string> = {
  unknown: '状态未知', available: '空闲', busy: '执行中',
}

/** 审核模式选「自动」时，必须有对应 Preset 的固定只读 Reviewer 可用。 */
export function reviewAgent(
  item: (typeof POLICY_REVIEW_MODES)[number],
  agents: AgentView[],
): AgentView | undefined {
  return agents.find(agent => (
    agent.agentId === item.agentId && agent.preset === item.preset && agent.enabled && agent.assignable
  ))
}

export function nextQuickAutonomy(autonomy: Autonomy): Autonomy | undefined {
  if (autonomy === 'auto') return 'confirm'
  if (autonomy === 'confirm') return 'auto'
  return undefined
}

export function policySavePayload(
  draft: ProjectPolicy | Partial<ProjectPolicy>,
  loaded: ProjectPolicy,
): { patch: Partial<ProjectPolicy>; expectedRevision: number } {
  const patch: Partial<ProjectPolicy> = {}
  for (const key of POLICY_FIELDS) {
    if (key === 'reviewerDistinctModel') {
      if (draft[key] !== undefined && Boolean(draft[key]) !== Boolean(loaded[key])) {
        Object.assign(patch, { [key]: Boolean(draft[key]) })
      }
      continue
    }
    if (draft[key] !== undefined && draft[key] !== loaded[key]) {
      Object.assign(patch, { [key]: draft[key] })
    }
  }
  return { patch, expectedRevision: loaded.revision }
}

export function isPolicyDirty(
  draft: ProjectPolicy | Partial<ProjectPolicy> | undefined,
  loaded: ProjectPolicy | undefined,
): boolean {
  if (!draft || !loaded) return false
  return Object.keys(policySavePayload(draft, loaded).patch).length > 0
}

export function shouldClosePolicy(dirty: boolean, confirm: () => boolean): boolean {
  return !dirty || confirm()
}

export function policySaveNotice(result: { revision?: number }): string {
  const revision = result.revision === undefined ? '策略已保存' : `已保存 revision ${result.revision}`
  return `${revision}；后续派发与自动推进读取新策略，运行中的会话不会中途切换模型或权限。`
}

export function nextPolicyDraft(
  currentDraft: ProjectPolicy | Partial<ProjectPolicy> | undefined,
  previousPolicy: ProjectPolicy | undefined,
  nextPolicy: ProjectPolicy | undefined,
): ProjectPolicy | Partial<ProjectPolicy> | undefined {
  if (!currentDraft || !previousPolicy) return nextPolicy
  return isPolicyDirty(currentDraft, previousPolicy) ? currentDraft : nextPolicy
}

/** 审核模式为「自动」但没有可用 Reviewer 的字段；非空时禁止保存。 */
export function unavailableReviewModes(
  draft: ProjectPolicy | Partial<ProjectPolicy> | undefined,
  agents: AgentView[],
): typeof POLICY_REVIEW_MODES {
  if (!draft) return []
  return POLICY_REVIEW_MODES.filter(item => draft[item.key] === 'automatic' && !reviewAgent(item, agents))
}

/** 数值字段越界；返回第一条可读原因，用于保存前的内联提示。 */
export function policyNumberError(draft: ProjectPolicy | Partial<ProjectPolicy> | undefined): string | undefined {
  if (!draft) return undefined
  for (const item of POLICY_NUMBERS) {
    const value = draft[item.key]
    if (value === undefined) continue
    if (!Number.isInteger(value) || value < item.min || value > item.max) {
      return `${item.label}必须是 ${item.min}-${item.max} 的整数`
    }
  }
  return undefined
}

/** Host 会拒绝启用的开关：UI 必须禁用并给出原因，避免用户白点。 */
export function unavailablePolicyFlags(
  capabilities: { autoPush: boolean; autoMerge: boolean; projectWorkerLimit: boolean } | undefined,
): { key: 'autoPush' | 'autoMerge'; reason: string }[] {
  const output: { key: 'autoPush' | 'autoMerge'; reason: string }[] = []
  if (!capabilities?.autoPush) output.push({ key: 'autoPush', reason: '自动推送未接入：Host 拒绝启用' })
  if (!capabilities?.autoMerge) output.push({ key: 'autoMerge', reason: '自动合并未接入：Host 拒绝启用' })
  return output
}
