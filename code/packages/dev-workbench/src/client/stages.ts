import type { AssetView } from '../shared/api.js'
import type { SectionId } from './navigation.js'
import { lifecycleOf } from './projections.js'

/** 主流程阶段：需求起草 → 需求基线 → 方案与开发（可跳过）→ 功能用例 → 执行与验收 → 缺陷与交付。 */
export type StageId = 'requirements' | 'baseline' | 'plan' | 'cases' | 'execution' | 'delivery'
/** done 已通过；current 当前停在这里；pending 还没轮到；skipped 业务上不需要；unknown 资产快照没有可信来源。 */
export type StageState = 'done' | 'current' | 'pending' | 'skipped' | 'unknown'
export interface StageStep { id: StageId; label: string; state: StageState }
/** 阶段主按钮只跳既有页面，不新增台账、不新增 Host 工具。 */
export interface StageAction { label: string; page: SectionId; review?: boolean; lifecycle?: string }
export interface StageProgress {
  /** 当前阶段；数据不可用时不给阶段结论。 */
  current?: StageId
  headline: string
  detail: string
  action?: StageAction
  steps: readonly StageStep[]
}

/** 项目级研发模式：required 需要研发改动（缺省）；none 整个项目跳过方案与开发阶段。 */
export type ProjectDevelopment = 'required' | 'none'

/** pass 门禁全过；fail 有失败项；unknown 快照不可信，不给结论。 */
export type GateState = 'pass' | 'fail' | 'unknown'
export interface GateSummary { state: GateState; failures: readonly string[] }

/**
 * 质量门禁状态：失败项由 Python 侧 catalog.apply_gates 算好放进快照，
 * 页面只做展示分流——阈值口径不能在前端复算，否则同一项目会出现两套门禁结论。
 */
export function gateSummary(assets: AssetView | undefined): GateSummary {
  if (!assets || assets.errors.length) return { state: 'unknown', failures: [] }
  const failures = assets.qualityGates?.failures ?? []
  return { state: failures.length ? 'fail' : 'pass', failures }
}

const STAGES: readonly { id: StageId; label: string }[] = [
  { id: 'requirements', label: '需求起草' },
  { id: 'baseline', label: '需求基线' },
  { id: 'plan', label: '方案与开发' },
  { id: 'cases', label: '功能用例' },
  { id: 'execution', label: '执行与验收' },
  { id: 'delivery', label: '缺陷与交付' },
]

/**
 * 用已加载的项目资产快照判断主流程停在哪个阶段。
 * 只读快照，不落状态：执行结果与版本测试计划不在资产快照里，执行之后的阶段一律标 unknown，不臆造通过结论。
 */
export function stageProgress(assets: AssetView | undefined, development: ProjectDevelopment = 'required'): StageProgress {
  if (!assets || assets.errors.length) {
    return {
      headline: '数据不可用',
      detail: '当前项目数据读取失败或尚未读取，先处理数据问题再判断阶段。',
      steps: STAGES.map(step => ({ ...step, state: 'unknown' as StageState })),
    }
  }
  const rows = assets.requirements || []
  const summary = assets.summary
  const pending = rows.filter(row => lifecycleOf(row.status) !== 'active')
  const active = rows.filter(row => lifecycleOf(row.status) === 'active')
  // 需求级「不需要开发」：code_impact 缺省按 module 处理，只有显式写 none 才跳过方案与开发。
  const needsDevelopment = active.filter(row => row.codeImpact !== 'none')
  const proposals = assets.proposals || []
  const openProposals = summary?.openProposals ?? proposals.filter(row => row.status === 'draft').length
  const decidedProposal = proposals.some(row => row.status === 'accepted' || row.status === 'implemented')
  const functionalCases = summary?.functionalCases ?? (assets.functionalCases || []).length
  const pendingReviews = summary?.pendingReviews ?? (assets.functionalCases || []).filter(row => !row.reviewed).length
  const states: Record<StageId, StageState> = { requirements: 'pending', baseline: 'pending', plan: 'pending', cases: 'pending', execution: 'unknown', delivery: 'unknown' }
  if (!rows.length) {
    states.requirements = 'current'
    return {
      current: 'requirements',
      headline: '先写需求草稿',
      detail: '项目还没有需求：先把要解决的问题写成草稿需求；评审通过（启用）后才会进入基线。',
      action: { label: '写第一条需求', page: 'requirements' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  states.requirements = 'done'
  if (pending.length) {
    states.baseline = 'current'
    return {
      current: 'baseline',
      headline: '需求待评审进入基线',
      detail: `还有 ${pending.length} 条需求没有进入基线：只有评审通过并启用的需求才计入覆盖率分母。`,
      // 待启用需求全是草稿时带上生命周期筛选，点进去就能逐条评审。
      action: { label: `评审并启用 ${pending.length} 条需求`, page: 'requirements', lifecycle: pending.every(row => lifecycleOf(row.status) === 'draft') ? 'draft' : undefined },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  states.baseline = 'done'
  // 产品文档与需求基线同属 S2：需求全部进基线后，文档缺失/过期/不合规仍算这一步没做完。
  const docs = assets.productDocs
  const usableDocs = docs?.available ? docs : undefined
  const blockingDocs = (usableDocs?.modules || []).filter(row => row.state === 'missing' || row.state === 'stale' || row.state === 'invalid')
  const draftDocs = (usableDocs?.modules || []).filter(row => row.state === 'draft')
  if (blockingDocs.length) {
    states.baseline = 'current'
    return {
      current: 'baseline',
      headline: '需求已进基线，产品文档待同步',
      detail: `${blockingDocs.length} 个模块的产品文档缺失、过期或不合规：需求已进基线，产品文档要同步到同一版再进入下一阶段。`,
      action: { label: `更新 ${blockingDocs.length} 个模块的产品文档`, page: 'docs' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  // 草稿产品文档不拦阶段；快照没有可信来源时只说明待确认，不给同步结论。
  const docNote = !usableDocs
    ? '产品文档状态待确认：当前资产快照没有可用的产品文档状态，先不要据此判断是否已同步。'
    : draftDocs.length ? `另有 ${draftDocs.length} 个模块的产品文档仍是草稿，待确认后同步。` : ''
  // 项目级「不需要开发」压过需求级：整段跳过方案与开发，草稿方案也不再拦阶段。
  if (development !== 'none' && openProposals > 0) {
    states.plan = 'current'
    return {
      current: 'plan',
      headline: '技术方案待定稿',
      detail: `有 ${openProposals} 份技术方案仍是草稿：定稿或否决后才需要判断是否进入开发。${docNote}`,
      action: { label: `定稿 ${openProposals} 份技术方案`, page: 'proposals' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  if (development !== 'none' && needsDevelopment.length && !decidedProposal) {
    states.plan = 'current'
    return {
      current: 'plan',
      headline: '基线需求需要开发，先落技术方案',
      detail: `有 ${needsDevelopment.length} 条基线需求标记为需要改代码，但还没有定稿的技术方案；如果其中有些需求只改文档或配置，在需求列表把它们标为「不需要开发」，就会直接从需求进入测试。${docNote}`,
      action: { label: '写技术方案', page: 'proposals' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  // 项目级开关关掉、方案已定稿或全部基线需求都不需要开发：这个项目不需要走方案与开发，直接进入测试设计。
  states.plan = development === 'none' || !decidedProposal ? 'skipped' : 'done'
  if (!functionalCases) {
    states.cases = 'current'
    return {
      current: 'cases',
      headline: '为基线需求设计功能用例',
      detail: `基线需求还没有功能用例：先把正向、边界与异常场景写清楚，评审后再谈执行。${docNote}`,
      action: { label: '设计功能用例', page: 'cases' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  if (pendingReviews) {
    states.cases = 'current'
    return {
      current: 'cases',
      headline: '功能用例待评审',
      detail: `有 ${pendingReviews} 个功能用例还没有评审：未评审的用例不能作为验收依据。${docNote}`,
      action: { label: `评审 ${pendingReviews} 个功能用例`, page: 'cases', review: true },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  states.cases = 'done'
  // S6 缺陷与交付接快照 openDefects：有未关闭缺陷停在此段并给唯一出口，清零标完成，缺失保持待确认。
  const openDefects = summary?.openDefects
  if (typeof openDefects === 'number' && openDefects > 0) {
    states.delivery = 'current'
    return {
      current: 'delivery',
      headline: '缺陷待闭环',
      detail: `有 ${openDefects} 个缺陷未关闭：处理并复核后再交付。${docNote}`,
      action: { label: `处理 ${openDefects} 个未关闭缺陷`, page: 'defects' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  if (typeof openDefects === 'number') states.delivery = 'done'
  const defectNote = typeof openDefects === 'number' && openDefects === 0 ? '缺陷已闭环（未关闭 0 项）。' : ''
  return {
    current: 'execution',
    headline: '执行与验收待确认',
    detail: `用例已评审，下一步是执行并留下证据；执行结果不在项目资产快照里，请到「测试执行」页确认。${defectNote}${docNote}`,
    action: { label: '去测试执行', page: 'execution' },
    steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
  }
}
