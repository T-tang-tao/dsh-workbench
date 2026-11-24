import type { AssetView, AutomationView, DocumentList } from '../shared/api.js'
import type { SectionId } from './navigation.js'
import {
  defectStatusLabel,
  feedbackStatusLabel,
  proposalStatusLabel,
  requirementRiskLabel,
  requirementStatusLabel,
} from '../shared/task-labels.js'

/**
 * 项目资产关系网络（只读派生）。
 *
 * 不新建关系台账：每条边都来自既有资产字段（requirementIds / caseIds / linkedRequirementIds 等），
 * 缺键或引用不存在的资产一律不产边，避免页面把「不知道」画成「没有关系」。
 */
export type AssetKind = 'module' | 'requirement' | 'case' | 'automation' | 'api' | 'defect' | 'proposal' | 'feedback' | 'document' | 'productDoc'
export type RelationKind = '来源于' | '细化为' | '验证于' | '执行于' | '发现' | '归属于' | '记录于'

export interface AssetNode {
  id: string
  kind: AssetKind
  label: string
  module: string
  section: SectionId
  /** 补充说明（接口方法、用例优先级、文档状态等），列表里作为次要信息展示。 */
  detail?: string
}
export interface AssetEdge { from: string; to: string; kind: RelationKind }
export interface AssetGap {
  id: string
  title: string
  detail: string
  section: SectionId
  module?: string
  /** 下钻到列表页时写进该页 ViewFilter.query 的稳定 ID。 */
  query?: string
}
export interface AssetIndex {
  nodes: Map<string, AssetNode>
  edges: AssetEdge[]
  gaps: AssetGap[]
}

const PRODUCT_DOC_STATE_LABELS: Record<string, string> = {
  missing: '待补', invalid: '不合规', draft: '草稿', stale: '待同步', ok: '已同步',
}
const productDocStateLabel = (value: string): string => PRODUCT_DOC_STATE_LABELS[value] ?? value

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  module: '模块',
  requirement: '需求',
  case: '功能用例',
  automation: '自动化资产',
  api: '接口定义',
  defect: '缺陷',
  proposal: '方案',
  feedback: 'Issue',
  document: '项目资料',
  productDoc: '产品文档',
}

/** 产品文档版本号：数据源可能已带 v 前缀，页面只补一次。 */
export function versionLabel(version: string): string {
  return version.startsWith('v') ? version : `v${version}`
}

/** 关系词：同一类关系在边的起点与终点两侧读法不同，页面按锚点所在侧取词。 */
const RELATION_PHRASE: Record<RelationKind, { out: string; in: string }> = {
  来源于: { out: '提供来源', in: '来源于' },
  细化为: { out: '细化为', in: '细化自' },
  验证于: { out: '验证于', in: '被验证' },
  执行于: { out: '执行于', in: '被执行' },
  发现: { out: '发现于', in: '发现的缺陷' },
  归属于: { out: '归属于', in: '包含' },
  记录于: { out: '记录于', in: '记录在' },
}
const RELATION_ORDER: RelationKind[] = ['来源于', '细化为', '验证于', '执行于', '发现', '归属于', '记录于']

export interface RelationGroup { kind: RelationKind; label: string; nodes: AssetNode[] }

const id = {
  module: (value: string) => `module:${value}`,
  requirement: (value: string) => `requirement:${value}`,
  testCase: (value: string) => `case:${value}`,
  automation: (value: string) => `automation:${value}`,
  api: (value: string) => `api:${value}`,
  defect: (value: string) => `defect:${value}`,
  proposal: (value: string) => `proposal:${value}`,
  feedback: (value: string) => `feedback:${value}`,
  document: (value: string) => `document:${value}`,
  productDoc: (value: string) => `product-doc:${value}`,
}

/** 产品文档是否算覆盖该需求：文档缺失/过期/无效，或需求落在未覆盖清单里，都算缺口。 */
function docCoversRequirement(index: AssetIndex, module: string, requirementId: string): boolean | null {
  const node = index.nodes.get(id.productDoc(module))
  if (!node) return null
  const uncovered = node.detail?.includes(`未覆盖:${requirementId}`) ?? false
  return !uncovered
}

export function buildAssetIndex(input: { assets?: AssetView; automation?: AutomationView; documents?: DocumentList }): AssetIndex {
  const nodes = new Map<string, AssetNode>()
  const edges: AssetEdge[] = []
  const gaps: AssetGap[] = []
  const assets = input.assets
  const automation = input.automation

  const ensureModule = (moduleId: string): string => {
    const key = id.module(moduleId)
    if (!nodes.has(key)) nodes.set(key, { id: key, kind: 'module', label: moduleId, module: moduleId, section: 'requirements' })
    return key
  }
  const addEdge = (from: string, to: string, kind: RelationKind): void => {
    if (!nodes.has(from) || !nodes.has(to)) return
    edges.push({ from, to, kind })
  }

  for (const module of assets?.modules ?? []) {
    const key = ensureModule(module.id)
    const node = nodes.get(key)!
    node.label = module.name || module.id
    node.detail = `需求 ${module.requirements} · 用例 ${module.functionalCases}`
  }

  const requirementIds = new Set<string>()
  for (const requirement of assets?.requirements ?? []) {
    const key = id.requirement(requirement.id)
    requirementIds.add(requirement.id)
    nodes.set(key, {
      id: key, kind: 'requirement', label: requirement.title || requirement.id, module: requirement.module,
      section: 'requirements', detail: `${requirementStatusLabel(requirement.status)} · ${requirementRiskLabel(requirement.risk)}`,
    })
    if (requirement.module) addEdge(key, ensureModule(requirement.module), '归属于')
  }

  for (const testCase of assets?.functionalCases ?? []) {
    const key = id.testCase(testCase.caseId)
    nodes.set(key, {
      id: key, kind: 'case', label: testCase.title || testCase.caseId, module: testCase.module,
      section: 'cases', detail: `${testCase.priority} · ${testCase.reviewed === false ? '待评审' : '已评审'}`,
    })
    if (testCase.module) addEdge(key, ensureModule(testCase.module), '归属于')
    const requirementLinks = testCase.requirementIds ?? []
    for (const requirementId of requirementLinks) addEdge(key, id.requirement(requirementId), '验证于')
    for (const automationId of testCase.automationCaseIds ?? []) addEdge(id.automation(automationId), key, '执行于')
  }

  for (const definition of automation?.apis ?? []) {
    const key = id.api(definition.id)
    nodes.set(key, {
      id: key, kind: 'api', label: `${definition.method} ${definition.path}`, module: definition.module,
      section: 'automation', detail: `${ASSET_KIND_LABEL.api}${definition.deprecated ? ' · 已废弃' : ''}`,
    })
    if (definition.module) addEdge(key, ensureModule(definition.module), '归属于')
  }
  for (const apiCase of automation?.apiCases ?? []) {
    const key = id.automation(apiCase.caseId)
    nodes.set(key, {
      id: key, kind: 'automation', label: apiCase.title || apiCase.caseId, module: apiCase.module,
      section: 'automation', detail: `单接口 · ${apiCase.reviewed ? '已评审' : '待评审'}`,
    })
    if (apiCase.module) addEdge(key, ensureModule(apiCase.module), '归属于')
    for (const requirementId of apiCase.requirementIds) addEdge(key, id.requirement(requirementId), '验证于')
    for (const caseId of apiCase.functionalCaseIds) addEdge(key, id.testCase(caseId), '执行于')
  }
  for (const scenario of automation?.scenarios ?? []) {
    const key = id.automation(scenario.caseId)
    nodes.set(key, {
      id: key, kind: 'automation', label: scenario.title || scenario.caseId, module: scenario.module,
      section: 'automation', detail: `业务场景 · ${scenario.reviewed ? '已评审' : '待评审'}`,
    })
    if (scenario.module) addEdge(key, ensureModule(scenario.module), '归属于')
    for (const requirementId of scenario.requirementIds) addEdge(key, id.requirement(requirementId), '验证于')
    for (const caseId of scenario.functionalCaseIds) addEdge(key, id.testCase(caseId), '执行于')
  }

  for (const defect of assets?.defects ?? []) {
    const key = id.defect(defect.id)
    nodes.set(key, {
      id: key, kind: 'defect', label: defect.title || defect.id, module: defect.module,
      section: 'defects', detail: `${requirementRiskLabel(defect.severity)} · ${defectStatusLabel(defect.status)}`,
    })
    if (defect.module) addEdge(key, ensureModule(defect.module), '归属于')
    for (const caseId of defect.caseIds) addEdge(key, id.testCase(caseId), '发现')
    for (const requirementId of defect.requirementIds ?? []) addEdge(key, id.requirement(requirementId), '来源于')
  }

  for (const proposal of assets?.proposals ?? []) {
    const key = id.proposal(proposal.id)
    nodes.set(key, {
      id: key, kind: 'proposal', label: proposal.title || proposal.id, module: proposal.module,
      section: 'proposals', detail: `${proposal.kind === 'new-module' ? '新增模块' : '迭代现有模块'} · ${proposalStatusLabel(proposal.status)}`,
    })
    if (proposal.module) addEdge(key, ensureModule(proposal.module), '归属于')
    for (const requirementId of proposal.linkedRequirementIds) addEdge(id.requirement(requirementId), key, '细化为')
  }

  for (const feedback of assets?.feedback ?? []) {
    const key = id.feedback(feedback.id)
    nodes.set(key, {
      id: key, kind: 'feedback', label: feedback.title || feedback.id, module: feedback.module,
      section: 'feedback', detail: feedbackStatusLabel(feedback.status),
    })
    if (feedback.module) addEdge(key, ensureModule(feedback.module), '归属于')
    if (feedback.linkedRequirementId) addEdge(id.requirement(feedback.linkedRequirementId), key, '来源于')
  }

  for (const module of assets?.productDocs?.modules ?? []) {
    const key = id.productDoc(module.moduleId)
    nodes.set(key, {
      id: key, kind: 'productDoc', label: module.name || module.moduleId, module: module.moduleId,
      section: 'docs', detail: `${productDocStateLabel(module.state)}${module.version ? ` · ${versionLabel(module.version)}` : ''}`,
    })
    if (module.moduleId) addEdge(key, ensureModule(module.moduleId), '归属于')
    for (const requirementId of module.uncoveredRequirements) {
      const node = nodes.get(key)
      if (node) node.detail = `${node.detail ?? ''} 未覆盖:${requirementId}`
    }
    if (module.state === 'stale' || module.state === 'missing' || module.state === 'invalid') {
      gaps.push({
        id: `gap:doc:${module.moduleId}`, title: `产品文档${module.state === 'stale' ? '过期' : module.state === 'missing' ? '缺失' : '无效'}`,
        detail: `${module.name || module.moduleId}：需求追溯不可信，先补产品文档再评审需求。`, section: 'docs', module: module.moduleId,
      })
    }
  }

  for (const document of input.documents?.documents ?? []) {
    const key = id.document(document.path)
    nodes.set(key, {
      id: key, kind: 'document', label: document.title || document.path, module: document.module,
      section: 'files', detail: document.path,
    })
    if (document.module) addEdge(key, ensureModule(document.module), '归属于')
  }

  // 缺口：只报「有资产但关系断了」的情况，不把整个模块没有资产当成缺口。
  const verifying = new Set(edges.filter(edge => edge.kind === '验证于').map(edge => edge.to))
  for (const requirement of assets?.requirements ?? []) {
    if (!verifying.has(id.requirement(requirement.id))) {
      gaps.push({
        id: `gap:req-case:${requirement.id}`, title: '需求没有功能用例',
        detail: `${requirement.id} ${requirement.title} 还没有用例验证，验收标准目前只写在需求里。`,
        section: 'cases', module: requirement.module, query: requirement.id,
      })
    }
    const covered = requirement.module ? docCoversRequirement(buildIndexView(nodes, edges, gaps), requirement.module, requirement.id) : null
    if (covered === false || covered === null) {
      gaps.push({
        id: `gap:req-doc:${requirement.id}`, title: covered === null ? '需求未纳入产品文档' : '需求未被产品文档覆盖',
        detail: `${requirement.id} ${requirement.title} 在当前产品文档里找不到覆盖说明。`,
        section: 'docs', module: requirement.module,
      })
    }
  }
  for (const testCase of assets?.functionalCases ?? []) {
    if (!(testCase.requirementIds ?? []).length) {
      gaps.push({
        id: `gap:case:${testCase.caseId}`, title: '功能用例未关联需求',
        detail: `${testCase.caseId} ${testCase.title} 没有来源需求，通过后也无法计入需求覆盖。`,
        section: 'cases', module: testCase.module, query: testCase.caseId,
      })
    }
  }
  for (const defect of assets?.defects ?? []) {
    if (!defect.regressionCaseIds.length && defect.status !== 'closed') {
      gaps.push({
        id: `gap:defect:${defect.id}`, title: '缺陷没有回归用例',
        detail: `${defect.id} ${defect.title} 关闭前必须指定回归用例。`,
        section: 'defects', module: defect.module, query: defect.id,
      })
    }
  }
  for (const feedback of assets?.feedback ?? []) {
    if (!feedback.linkedRequirementId && feedback.status !== 'converted' && feedback.status !== 'closed') {
      gaps.push({
        id: `gap:feedback:${feedback.id}`, title: 'Issue 未转化',
        detail: `${feedback.id} ${feedback.title} 还没有转成需求或方案，也未关闭。`,
        section: 'feedback', module: feedback.module, query: feedback.id,
      })
    }
  }
  for (const proposal of assets?.proposals ?? []) {
    if (!proposal.linkedRequirementIds.length && proposal.status === 'draft') {
      gaps.push({
        id: `gap:proposal:${proposal.id}`, title: '方案未关联需求',
        detail: `${proposal.id} ${proposal.title} 是草稿且没有关联需求，审阅时无法判断影响范围。`,
        section: 'proposals', module: proposal.module, query: proposal.id,
      })
    }
  }

  return { nodes, edges, gaps }
}

function buildIndexView(nodes: Map<string, AssetNode>, edges: AssetEdge[], gaps: AssetGap[]): AssetIndex {
  return { nodes, edges, gaps }
}

/** 锚点的一跳关系，按关系词分组；同一对方资产在同一组里只出现一次。 */
export function neighbours(index: AssetIndex, nodeId: string): RelationGroup[] {
  const groups = new Map<string, RelationGroup>()
  const seen = new Set<string>()
  for (const edge of index.edges) {
    const out = edge.from === nodeId
    const incoming = edge.to === nodeId
    if (!out && !incoming) continue
    const other = index.nodes.get(out ? edge.to : edge.from)
    if (!other) continue
    const phrase = out ? RELATION_PHRASE[edge.kind].out : RELATION_PHRASE[edge.kind].in
    const key = `${phrase}:${other.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const group = groups.get(phrase) ?? { kind: edge.kind, label: phrase, nodes: [] }
    group.nodes.push(other)
    groups.set(phrase, group)
  }
  return [...groups.values()]
    .map(group => ({ ...group, nodes: group.nodes.sort((left, right) => ASSET_KIND_LABEL[left.kind].localeCompare(ASSET_KIND_LABEL[right.kind], 'zh') || left.label.localeCompare(right.label, 'zh')) }))
    .sort((left, right) => RELATION_ORDER.indexOf(left.kind) - RELATION_ORDER.indexOf(right.kind) || left.label.localeCompare(right.label, 'zh'))
}

/** 资产存量计数（不含模块节点，避免把容器算成资产）。 */
export function countAssets(index: AssetIndex): Record<AssetKind, number> {
  const counts: Record<AssetKind, number> = { module: 0, requirement: 0, case: 0, automation: 0, api: 0, defect: 0, proposal: 0, feedback: 0, document: 0, productDoc: 0 }
  for (const node of index.nodes.values()) counts[node.kind] += 1
  return counts
}
