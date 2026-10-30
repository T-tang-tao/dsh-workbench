import { Bot, Bug, CircleGauge, ClipboardList, FileCheck2, FileText, FlaskConical, FolderKanban, FolderOpen, GitBranch, GitCompareArrows, LayoutDashboard, ListChecks, MessageSquarePlus, ScanSearch, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** 侧栏一级工作领域。 */
export type DomainId = 'cockpit' | 'project' | 'testing' | 'dev' | 'agents' | 'config'
/** 域内子页。 */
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
  description: '查看所有项目的进度、待办和 Agent 执行情况。',
  icon: LayoutDashboard,
  sections: [
    { id: 'cockpit', label: '工作驾驶舱', description: '查看所有项目的进度、待办和 Agent 执行情况。' },
  ],
}
const domainList: readonly DomainDefinition[] = [
  {
    id: 'project',
    key: 'dev-workbench-project',
    label: '项目管理',
    description: '维护产品文档、需求和项目资料。',
    icon: FolderKanban,
    sections: [
      { id: 'overview', label: '项目概览', description: '查看当前项目的覆盖、进度和待办。' },
      { id: 'docs', label: '产品文档', description: '浏览项目产品文档。' },
      { id: 'requirements', label: '需求列表', description: '管理需求及其用例关联。' },
      { id: 'feedback', label: '问题反馈', description: '登记问题，并推动转化为需求或方案。' },
      { id: 'files', label: '项目资料', description: '管理项目资料。' },
    ],
  },
  {
    id: 'testing',
    key: 'dev-workbench-testing',
    label: '测试管理',
    description: '分析、设计、执行测试并跟踪缺陷。',
    icon: FlaskConical,
    sections: [
      { id: 'analysis', label: '测试分析', description: '检查测试环境与需求覆盖。' },
      { id: 'cases', label: '测试用例', description: '管理功能用例、自动化用例和执行项。' },
      { id: 'automation', label: '接口与场景', description: '管理接口测试与业务场景。' },
      { id: 'execution', label: '测试执行', description: '运行测试，查看结果与历史证据。' },
      { id: 'defects', label: '缺陷管理', description: '跟踪缺陷、证据与回归范围。' },
    ],
  },
  {
    id: 'dev',
    key: 'dev-workbench-dev',
    label: '研发管理',
    description: '管理技术方案、开发任务和代码变更。',
    icon: GitBranch,
    sections: [
      { id: 'proposals', label: '技术方案', description: '审阅技术方案与影响范围。' },
      { id: 'tasks', label: '开发任务', description: '跟踪方案和测试计划中的开发任务。' },
      { id: 'changes', label: '代码变更与评审', description: '审阅代码变更和版本测试计划。' },
    ],
  },
  {
    id: 'agents',
    key: 'dev-workbench-agents',
    label: 'Agent 执行记录',
    description: '查看工作台任务和最近的 Agent 对话。',
    icon: Bot,
    sections: [
      { id: 'agents', label: 'Agent 执行记录', description: '查看工作台任务和最近的 Agent 对话。' },
    ],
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
  },
]
/** 侧栏顺序。 */
export const domains: readonly DomainDefinition[] = [cockpit, ...domainList]

/** 子页图标。 */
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
/** 需要测试环境的子页。 */
export function needsEnvironment(section: SectionId): boolean { return section === 'analysis' || section === 'cases' || section === 'automation' || section === 'execution' }
/** 不绑定单项目上下文的页面。 */
export function isWorkspaceWide(section: SectionId): boolean { return section === 'cockpit' }
/** 域内第一个子页。 */
export function firstSection(domain: DomainId): SectionId { return domainDefinition(domain).sections[0].id }

export interface LegacyPanel { key: string; domain: DomainId; section: SectionId; openEnvironment?: boolean }
/** 已保存的入口 key 映射到当前域名和子页。 */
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
/** 返回导航目标所属的域面板 key。 */
export function panelKey(target: SectionId | DomainId): string {
  return domains.some(domain => domain.id === target) ? domainDefinition(target as DomainId).key : domainOf(target as SectionId).key
}
/** 按子页返回页面定义。 */
export function pageDefinition(section: SectionId): SectionDefinition { return sectionDefinition(section) }
