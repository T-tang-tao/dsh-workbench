import type { AssetView } from '../shared/api.js'
import type { SectionId } from './navigation.js'
import { lifecycleOf } from './projections.js'

/** 主流程阶段：需求起草 → 需求基线 → 方案与开发（可跳过）→ 功能用例 → 执行与验收 → 缺陷闭环。 */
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
  { id: 'delivery', label: '缺陷闭环' },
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
  if (!active.length && pending.length) {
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
  states.baseline = pending.length ? 'current' : 'done'
  states.plan = development === 'none' || !needsDevelopment.length ? 'skipped' : 'unknown'
  // 模块级机检不能证明逐需求人工确认。
  const docs = assets.productDocs
  const usableDocs = docs?.available ? docs : undefined
  const blockingDocs = (usableDocs?.modules || []).filter(row => row.state === 'missing' || row.state === 'stale' || row.state === 'invalid')
  const draftDocs = (usableDocs?.modules || []).filter(row => row.state === 'draft')
  if (blockingDocs.length) {
    states.baseline = 'current'
    return {
      current: 'baseline',
      headline: '需求已进基线，产品文档待同步',
      detail: `${blockingDocs.length} 个模块的产品文档缺失、过期或不合规：请同步并逐需求审阅确认后，再开展需求开发和功能用例设计。`,
      action: { label: `更新 ${blockingDocs.length} 个模块的产品文档`, page: 'docs' },
      steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
    }
  }
  // 模块机检与逐需求确认是不同的证据。
  const docNote = !usableDocs
    ? '产品文档状态待确认：当前资产快照没有可用的产品文档状态，先不要据此判断是否已同步。'
    : draftDocs.length ? `另有 ${draftDocs.length} 个模块的产品文档仍是草稿，待确认后同步。` : ''
  // 方案状态不是开发完成证据；开发项保持待确认，用例设计可并行进行。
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
  // S6 缺陷闭环接快照 openDefects：有未关闭缺陷停在此段并给唯一出口，清零标完成，缺失保持待确认。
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
    detail: `项目用例评审数量不能证明逐需求测试条件已满足。请逐条核对产品文档确认、关联用例评审及所需开发完成情况；当前快照无法确认开发完成或测试结果。${defectNote}${docNote}`,
    action: { label: '核对需求测试条件', page: 'requirements' },
    steps: STAGES.map(step => ({ ...step, state: states[step.id] })),
  }
}

/** 六阶段各自的默认下钻页面：阶段条点击只跳既有专业页，不新增台账。 */
export const STAGE_TARGETS: Record<StageId, SectionId> = {
  requirements: 'requirements',
  baseline: 'docs',
  plan: 'proposals',
  cases: 'cases',
  execution: 'execution',
  delivery: 'defects',
}

/** 阶段判定依据：给页面一个可解释的「为什么停在这里」；缺数据一律写待确认，不写 0。 */
export interface StageSignal { id: StageId; label: string; basis: readonly string[] }

export function stageSignals(assets: AssetView | undefined, development: ProjectDevelopment = 'required'): StageSignal[] {
  if (!assets || assets.errors.length) {
    return STAGES.map(step => ({ id: step.id, label: step.label, basis: ['项目资产快照不可用，无法判定'] }))
  }
  const rows = assets.requirements || []
  const summary = assets.summary
  const active = rows.filter(row => lifecycleOf(row.status) === 'active')
  const draft = rows.filter(row => lifecycleOf(row.status) !== 'active')
  const docs = assets.productDocs?.available ? assets.productDocs.modules : undefined
  const blockedDocs = (docs || []).filter(row => row.state === 'missing' || row.state === 'stale' || row.state === 'invalid')
  const draftDocs = (docs || []).filter(row => row.state === 'draft')
  const functionalCases = summary?.functionalCases ?? (assets.functionalCases || []).length
  const pendingReviews = summary?.pendingReviews ?? (assets.functionalCases || []).filter(row => !row.reviewed).length
  const openDefects = summary?.openDefects
  const needsDevelopment = active.filter(row => row.codeImpact !== 'none')
  return STAGES.map(step => {
    if (step.id === 'requirements') {
      return { ...step, basis: rows.length ? [`需求 ${rows.length} 条（基线 ${active.length} · 草稿 ${draft.length}）`] : ['项目还没有需求'] }
    }
    if (step.id === 'baseline') {
      const basis = [`基线需求 ${active.length} 条 · 待启用 ${draft.length} 条`]
      if (!docs) basis.push('产品文档状态待确认：快照里没有可用状态')
      else basis.push(`产品文档 ${docs.length} 个模块（通过 ${docs.filter(row => row.state === 'ok').length} · 草稿 ${draftDocs.length} · 缺失/过期/无效 ${blockedDocs.length}）`)
      return { ...step, basis }
    }
    if (step.id === 'plan') {
      return {
        ...step,
        basis: development === 'none'
          ? ['项目研发模式为「不需要研发」']
          : needsDevelopment.length
            ? [`需要开发的需求 ${needsDevelopment.length} 条；开发完成与否不在资产快照里`]
            : ['没有需要开发改动的基线需求'],
      }
    }
    if (step.id === 'cases') {
      return { ...step, basis: [`功能用例 ${functionalCases} 个 · 待评审 ${pendingReviews} 个 · 已实现 ${summary?.implementedCases ?? '待确认'}`] }
    }
    if (step.id === 'execution') {
      return { ...step, basis: ['执行结果、版本测试计划与覆盖率不在资产快照里：以「测试 · 执行」页的记录为准'] }
    }
    return { ...step, basis: [typeof openDefects === 'number' ? `未关闭缺陷 ${openDefects} 个` : '缺陷口径待确认：快照缺 openDefects'] }
  })
}
