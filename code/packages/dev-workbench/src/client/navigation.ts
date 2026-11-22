import { Bot, Boxes, Bug, CircleGauge, ClipboardList, FileCheck2, FileText, FlaskConical, FolderKanban, FolderOpen, GitBranch, GitCompareArrows, LayoutDashboard, ListChecks, ListTodo, MessageSquarePlus, PackageCheck, Route, ScanSearch, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** 侧栏一级工作领域，按「整体 → 专业流程」排序：驾驶舱 → 需求 → 方案 → 测试 → 交付。 */
export type DomainId = 'cockpit' | 'work-center' | 'requirements' | 'plan' | 'testing' | 'delivery' | 'config' | 'agents'
/** 域内子页。 */
export type SectionId =
  | 'cockpit' | 'work-center' | 'projects' | 'project-works'
  | 'overview' | 'assets' | 'work'
  | 'docs' | 'requirements' | 'feedback' | 'files'
  | 'analysis' | 'cases' | 'automation' | 'execution' | 'defects'
  | 'proposals' | 'tasks' | 'changes'
  | 'agents'
  | 'config'

export interface SectionDefinition {
  id: SectionId
  label: string
  description: string
  /** 档案页：只从上一级下钻进入，不占页签；页签始终停在它所属的总览视图。 */
  hidden?: boolean
}
export interface DomainDefinition {
  id: DomainId
  /** main 面板 key；sidebar.panellist 的 id 必须与它一致。 */
  key: string
  label: string
  description: string
  icon: LucideIcon
  sections: readonly SectionDefinition[]
  /** 是否占用侧栏位次；false 的域只保留 main 面板，入口放在页头动作区。 */
  sidebar: boolean
}

const cockpit: DomainDefinition = {
  id: 'cockpit',
  key: 'dev-workbench-cockpit',
  label: '驾驶舱',
  description: '先看等你决定的事与正在跑的 Agent 任务；需要细节时从项目总览下钻。',
  icon: LayoutDashboard,
  sections: [
    { id: 'cockpit', label: '我的工作', description: '等你决定的事、正在跑的任务，以及按角色归属的待办。' },
    { id: 'projects', label: '项目总览', description: '全部项目的关键进度、待处理与风险；进入项目看它的档案。' },
    { id: 'overview', label: '产品生命线', description: '产品走到哪一步、卡在哪、下一步做什么。', hidden: true },
    { id: 'assets', label: '共同资产', description: '项目积累了什么、彼此怎么关联、关联哪里断了。', hidden: true },
    { id: 'work', label: '工作任务', description: '从任意工作入口发起任务，查看进行中的任务与最近执行记录。', hidden: true },
    { id: 'project-works', label: '关联工作', description: '查看当前项目关联的统一 Work 记录。', hidden: true },
  ],
  sidebar: true,
}
const workCenter: DomainDefinition = {
  id: 'work-center',
  key: 'dev-workbench-work-center',
  label: '工作中心',
  description: '跨项目创建、查找和管理 Work；工作不要求先关联项目。',
  icon: ListTodo,
  sections: [
    { id: 'work-center', label: '全部工作', description: '查看和创建独立 Work，进入详情了解目标与当前状态。' },
  ],
  sidebar: true,
}
const domainList: readonly DomainDefinition[] = [
  {
    id: 'requirements',
    key: 'dev-workbench-requirements',
    label: '需求',
    description: '整理产品文档、资料与需求，记录问题；评审通过后进入基线。',
    icon: ClipboardList,
    sections: [
      { id: 'requirements', label: '需求', description: '管理需求及其用例关联。' },
      { id: 'docs', label: '产品文档', description: '浏览项目产品文档。' },
      { id: 'files', label: '项目资料', description: '上传并管理待整理的原始资料。' },
      { id: 'feedback', label: '问题', description: '记录待处理问题；能复现的提缺陷，需要排期的交给主控转需求。' },
    ],
    sidebar: true,
  },
  {
    id: 'plan',
    key: 'dev-workbench-plan',
    label: '方案',
    description: '审阅技术方案，并据此拆解开发任务。',
    icon: GitBranch,
    sections: [
      { id: 'proposals', label: '方案', description: '审阅技术方案与影响范围。' },
      { id: 'tasks', label: '开发任务', description: '跟踪方案和测试计划中的开发任务。' },
    ],
    sidebar: true,
  },
  {
    id: 'testing',
    key: 'dev-workbench-testing',
    label: '测试',
    description: '设计用例、执行测试并跟踪缺陷。',
    icon: FlaskConical,
    sections: [
      { id: 'cases', label: '测试用例', description: '管理功能用例、自动化用例和执行项。' },
      { id: 'analysis', label: '测试分析', description: '检查测试环境与需求覆盖。' },
      { id: 'automation', label: '接口与场景', description: '管理接口测试与业务场景。' },
      { id: 'execution', label: '测试执行', description: '运行测试，查看结果与历史证据。' },
      { id: 'defects', label: '缺陷', description: '跟踪缺陷、证据与回归范围。' },
    ],
    sidebar: true,
  },
  {
    id: 'delivery',
    key: 'dev-workbench-delivery',
    label: '交付',
    description: '审阅代码变更并推进上线交付。',
    icon: PackageCheck,
    sections: [
      { id: 'changes', label: '代码变更与评审', description: '审阅代码变更和版本测试计划。' },
    ],
    sidebar: true,
  },
  {
    id: 'agents',
    key: 'dev-workbench-agents',
    label: 'Agent 执行记录',
    description: '查看工作台交给 Agent 的任务；会话归档后它的记录不再展示。',
    icon: Bot,
    sections: [
      { id: 'agents', label: 'Agent 执行记录', description: '查看工作台交给 Agent 的任务；会话归档后它的记录不再展示。' },
    ],
    sidebar: false,
  },
  {
    id: 'config',
    key: 'dev-workbench-config',
    label: '项目配置',
    description: '设置项目数据、解释器和默认项。',
    icon: Settings2,
    sections: [
      { id: 'config', label: '项目配置', description: '设置项目数据、解释器和默认项。' },
    ],
    sidebar: false,
  },
]
/** 域顺序：同时是侧栏位次与面板注册顺序。 */
export const domains: readonly DomainDefinition[] = [cockpit, workCenter, ...domainList]
/** 侧栏入口（项目配置与 Agent 执行记录不占位次，入口在页头动作区）。 */
export const sidebarDomains: readonly DomainDefinition[] = domains.filter(domain => domain.sidebar)

/** 子页图标。 */
export const sectionIcons: Partial<Record<SectionId, LucideIcon>> = {
  cockpit: LayoutDashboard,
  'work-center': ListTodo,
  projects: FolderKanban,
  'project-works': ListTodo,
  overview: Route,
  assets: Boxes,
  work: ListTodo,
  docs: FileText,
  requirements: ClipboardList,
  feedback: MessageSquarePlus,
  files: FolderOpen,
  analysis: ScanSearch,
  cases: FileCheck2,
  automation: ListChecks,
  execution: CircleGauge,
  defects: Bug,
  proposals: ClipboardList,
  tasks: ListChecks,
  changes: GitCompareArrows,
}

export function domainDefinition(id: DomainId): DomainDefinition { return domains.find(domain => domain.id === id)! }
export function domainOf(section: SectionId): DomainDefinition { return domains.find(domain => domain.sections.some(item => item.id === section))! }
export function sectionDefinition(section: SectionId): SectionDefinition {
  for (const domain of domains) { const found = domain.sections.find(item => item.id === section); if (found) return found }
  return domains[0].sections[0]
}
/** 需要测试环境的子页。 */
export function needsEnvironment(section: SectionId): boolean { return section === 'analysis' || section === 'cases' || section === 'automation' || section === 'execution' || section === 'defects' }
/** 不绑定单项目上下文的页面：驾驶舱总览、项目总览、配置与执行记录。 */
export function isWorkspaceWide(section: SectionId): boolean { return section === 'cockpit' || section === 'work-center' || section === 'projects' || section === 'config' || section === 'agents' }
/** 需要项目上下文的子页（决定页头项目选择器是否出现）。 */
export function needsProject(section: SectionId): boolean { return !isWorkspaceWide(section) }
/** 域内第一个子页。 */
export function firstSection(domain: DomainId): SectionId { return domainDefinition(domain).sections[0].id }

export interface LegacyPanel { key: string; domain: DomainId; section: SectionId; openEnvironment?: boolean }
/** 已保存的入口 key 映射到当前域名和子页；域 key 本身（如 dev-workbench-testing）不走这里，直接命中域。 */
export const legacyPanels: readonly LegacyPanel[] = [
  { key: 'dev-workbench', domain: 'cockpit', section: 'cockpit' },
  // 原「项目」域并入驾驶舱：旧入口落到产品生命线，保存的链接不失效。
  { key: 'dev-workbench-project-space', domain: 'cockpit', section: 'overview' },
  { key: 'dev-workbench-project', domain: 'requirements', section: 'files' },
  { key: 'dev-workbench-dev', domain: 'plan', section: 'proposals' },
  { key: 'dev-workbench-cases', domain: 'testing', section: 'cases' },
  { key: 'dev-workbench-automation', domain: 'testing', section: 'automation' },
  { key: 'dev-workbench-execution', domain: 'testing', section: 'execution' },
  { key: 'dev-workbench-reports', domain: 'testing', section: 'execution' },
  { key: 'dev-workbench-defects', domain: 'testing', section: 'defects' },
  { key: 'dev-workbench-changes', domain: 'delivery', section: 'changes' },
  { key: 'dev-workbench-environments', domain: 'testing', section: 'analysis', openEnvironment: true },
]
export function legacyTarget(key: string): LegacyPanel | undefined { return legacyPanels.find(panel => panel.key === key) }
/** 返回导航目标所属的域面板 key。 */
export function panelKey(target: SectionId | DomainId): string {
  return domains.some(domain => domain.id === target) ? domainDefinition(target as DomainId).key : domainOf(target as SectionId).key
}
/** 按子页返回页面定义。 */
export function pageDefinition(section: SectionId): SectionDefinition { return sectionDefinition(section) }
