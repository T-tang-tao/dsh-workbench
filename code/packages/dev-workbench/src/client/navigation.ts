import { Bot, Bug, CircleGauge, ClipboardList, FileCheck2, FileText, FlaskConical, FolderKanban, FolderOpen, GitBranch, GitCompareArrows, LayoutDashboard, ListChecks, MessageSquarePlus, ScanSearch, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** 侧栏一级入口：按工作领域划分，而不是按页面类型划分。 */
export type DomainId = 'cockpit' | 'project' | 'testing' | 'dev' | 'agents' | 'config'
/** 域内子页；同一个测试域的子页共享项目与环境快照。 */
export type SectionId =
  | 'cockpit'
  | 'overview' | 'docs' | 'requirements' | 'feedback' | 'files'
  | 'analysis' | 'cases' | 'automation' | 'execution' | 'defects'
  | 'proposals' | 'tasks' | 'changes'
  | 'agents'
  | 'config'

export interface SectionDefinition { id: SectionId; label: string; description: string }
export interface DomainDefinition {
  id: DomainId
  /** main 面板 key；sidebar.panellist 的 id 必须与它一致。 */
  key: string
  label: string
  description: string
  icon: LucideIcon
  sections: readonly SectionDefinition[]
}

const cockpit: DomainDefinition = {
  id: 'cockpit',
  key: 'dev-workbench-cockpit',
  label: '工作驾驶舱',
  description: '汇总所有可访问项目的进度、待处理事项与 Agent 执行情况，定位下一步工作。',
  icon: LayoutDashboard,
  sections: [
    { id: 'cockpit', label: '工作驾驶舱', description: '跨项目汇总进度、待办与 Agent 执行概况，只做展示与跳转。' },
  ],
}
const domainList: readonly DomainDefinition[] = [
  {
    id: 'project',
    key: 'dev-workbench-project',
    label: '项目管理',
    description: '产品文档、需求与项目资料，是测试与研发共同的上游。',
    icon: FolderKanban,
    sections: [
      { id: 'overview', label: '项目概览', description: '从需求覆盖、建设进度和执行结果，找到下一步工作。' },
      { id: 'docs', label: '产品文档', description: '只读浏览项目 docs 目录与模块 README，标题取自文档自身。' },
      { id: 'requirements', label: '需求列表', description: '按功能模块追踪需求、功能用例与自动化用例。' },
      { id: 'feedback', label: '问题反馈', description: '登记使用中的问题与痛点，转成需求或方案变更。' },
      { id: 'files', label: '文件管理', description: '上传、读取与清理项目资料。' },
    ],
  },
  {
    id: 'testing',
    key: 'dev-workbench-testing',
    label: '测试管理',
    description: '从分析到执行与缺陷，测试工程师的完整工作区。',
    icon: FlaskConical,
    sections: [
      { id: 'analysis', label: '测试分析', description: '检查环境、探活依赖并核对需求覆盖与风险。' },
      { id: 'cases', label: '测试用例', description: '管理功能设计、自动化资产和 pytest 实际执行项。' },
      { id: 'automation', label: '接口与场景', description: '维护接口测试，使用接口资产编排业务测试。' },
      { id: 'execution', label: '测试执行', description: '选择精确执行项，跟踪本次运行并核对历史证据。' },
      { id: 'defects', label: '缺陷管理', description: '从缺陷台账定位期望、实际与证据，准备准确的回归范围。' },
    ],
  },
  {
    id: 'dev',
    key: 'dev-workbench-dev',
    label: '研发管理',
    description: '方案、开发任务与代码变更，研发工程师的完整工作区。',
    icon: GitBranch,
    sections: [
      { id: 'proposals', label: '技术方案', description: '审阅新增模块与迭代方案，确认实施计划与影响范围。' },
      { id: 'tasks', label: '开发任务', description: '从已采纳方案、影响分析与版本测试计划派生开发任务。' },
      { id: 'changes', label: '代码变更与 Review', description: '分析远端提交影响，审阅版本测试计划并准备自动化更新。' },
    ],
  },
  {
    id: 'agents',
    key: 'dev-workbench-agents',
    label: 'Agent 执行记录',
    description: '工作台派发的 Agent 任务账与宿主最近会话集中查看。',
    icon: Bot,
    sections: [
      { id: 'agents', label: 'Agent 执行记录', description: '工作台任务账按创建时间倒序；宿主会话按工作区过滤。' },
    ],
  },
  {
    id: 'config',
    key: 'dev-workbench-config',
    label: '项目配置',
    description: '连接设置、工作区默认项、存量项目迁移与环境管理。',
    icon: Settings2,
    sections: [
      { id: 'config', label: '项目配置', description: '维护资产工作区、Python 解释器、默认项目与默认项目目录，并预览与执行存量项目迁移。' },
    ],
  },
]
/** 侧栏顺序：工作驾驶舱不绑定项目，固定排在所有域之前。 */
export const domains: readonly DomainDefinition[] = [cockpit, ...domainList]

/** 子页图标只用于域内提示，域入口图标来自 domains。 */
export const sectionIcons: Partial<Record<SectionId, LucideIcon>> = {
  cockpit: LayoutDashboard,
  overview: CircleGauge,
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
/** 需要测试环境的子页：其它页面不因环境变化刷新。 */
export function needsEnvironment(section: SectionId): boolean { return section === 'analysis' || section === 'cases' || section === 'automation' || section === 'execution' }
/** 跨项目页面：只读全局汇总，不绑定单项目上下文，也不因项目切换重载。 */
export function isWorkspaceWide(section: SectionId): boolean { return section === 'cockpit' }
/** 域内第一个子页，供侧栏入口首次打开时兜底。 */
export function firstSection(domain: DomainId): SectionId { return domainDefinition(domain).sections[0].id }

export interface LegacyPanel { key: string; domain: DomainId; section: SectionId; openEnvironment?: boolean }
/** 旧 main panel key 继续解析到新域名与子页，保存的链接不会失效。 */
export const legacyPanels: readonly LegacyPanel[] = [
  { key: 'dev-workbench', domain: 'project', section: 'overview' },
  { key: 'dev-workbench-requirements', domain: 'project', section: 'requirements' },
  { key: 'dev-workbench-cases', domain: 'testing', section: 'cases' },
  { key: 'dev-workbench-automation', domain: 'testing', section: 'automation' },
  { key: 'dev-workbench-execution', domain: 'testing', section: 'execution' },
  { key: 'dev-workbench-reports', domain: 'testing', section: 'execution' },
  { key: 'dev-workbench-defects', domain: 'testing', section: 'defects' },
  { key: 'dev-workbench-changes', domain: 'dev', section: 'changes' },
  { key: 'dev-workbench-environments', domain: 'testing', section: 'analysis', openEnvironment: true },
]
export function legacyTarget(key: string): LegacyPanel | undefined { return legacyPanels.find(panel => panel.key === key) }
/** 域面板 key ↔ 旧 key 的导航目标一致。 */
export function panelKey(target: SectionId | DomainId): string {
  return domains.some(domain => domain.id === target) ? domainDefinition(target as DomainId).key : domainOf(target as SectionId).key
}
/** 兼容旧调用：首页定义（按子页解析）。 */
export function pageDefinition(section: SectionId): SectionDefinition { return sectionDefinition(section) }
