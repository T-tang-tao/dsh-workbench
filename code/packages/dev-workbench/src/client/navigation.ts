import { AlertTriangle, Bot, Boxes, Bug, CircleGauge, ClipboardList, FileCheck2, FileText, FolderKanban, FolderOpen, GitBranch, GitCompareArrows, LayoutDashboard, LayoutGrid, ListChecks, ListTodo, MessageSquarePlus, Route, ScanSearch, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** 三个业务一级入口；Work 与 Project 合成「工作空间」的两个作用域，SuperAgent 主控由宿主侧栏独立注册。 */
export type DomainId = 'workspace' | 'agents' | 'settings'
export type SectionGroupId = 'mine' | 'overview' | 'version' | 'requirements' | 'documents' | 'development' | 'testing' | 'git'
export type SectionId = 'home' | 'cockpit' | 'work-center' | 'git-env' | 'projects' | 'project-works' | 'overview' | 'assets' | 'docs' | 'requirements' | 'feedback' | 'files' | 'analysis' | 'cases' | 'automation' | 'environments' | 'execution' | 'defects' | 'proposals' | 'tasks' | 'ui-design-assets' | 'changes' | 'releases' | 'capabilities' | 'agent-center' | 'policy' | 'records' | 'config'

export interface SectionDefinition { id: SectionId; label: string; description: string; hidden?: boolean; group?: SectionGroupId }
export interface SectionGroupDefinition { id: SectionGroupId; label: string }
export interface DomainDefinition { id: DomainId; key: string; label: string; description: string; icon: LucideIcon; sections: readonly SectionDefinition[]; groups?: readonly SectionGroupDefinition[]; sidebar: boolean }

/** 工作空间的分区：概览在前，我的工作随后；其余是项目作用域的专业分区。 */
export const workspaceGroups: readonly SectionGroupDefinition[] = [
  { id: 'overview', label: '概览' },
  { id: 'mine', label: '我的工作' },
  { id: 'version', label: '版本' },
  { id: 'requirements', label: '需求' },
  { id: 'documents', label: '文档' },
  { id: 'development', label: '研发' },
  { id: 'testing', label: '测试' },
  { id: 'git', label: 'Git 管理' },
]

/** 我的工作：工作区级页面，不绑定项目；待我决定排第一，工作入口与首页融合。 */
const mineSections: readonly SectionDefinition[] = [
  { id: 'cockpit', label: '待我决定', description: '汇总各项目等你处理的事项与正在跑的任务。', group: 'mine' },
  { id: 'work-center', label: '任务', description: '查看和创建工作任务。', group: 'mine' },
  { id: 'home', label: '工作入口', description: '发起和跟踪工作，并进入项目工作入口。', group: 'mine' },
]

const projectSections: readonly SectionDefinition[] = [
  { id: 'projects', label: '项目总览', description: '跨项目查看项目状态与待处理事项。', group: 'overview' },
  { id: 'overview', label: '产品生命线', description: '查看项目阶段、资产关系和下一步。', hidden: true, group: 'overview' },
  { id: 'project-works', label: '关联工作', description: '查看当前项目关联的工作任务。', hidden: true, group: 'overview' },
  { id: 'assets', label: '共同资产', description: '查看项目资产关系和缺口。', hidden: true, group: 'overview' },
  { id: 'requirements', label: '需求', description: '管理需求与验收标准。', group: 'requirements' },
  { id: 'docs', label: '产品文档', description: '浏览产品文档与项目资料。', group: 'documents' },
  { id: 'files', label: '项目资料', description: '管理项目资料。', group: 'documents' },
  { id: 'feedback', label: '问题', description: '记录和处理项目问题。', group: 'requirements' },
  { id: 'proposals', label: '方案', description: '审阅技术方案。', group: 'development' },
  { id: 'tasks', label: '开发任务', description: '查看开发任务投影。', group: 'development' },
  { id: 'ui-design-assets', label: '设计资产', description: '查看项目已批准的 UI 设计基线。', group: 'development' },
  { id: 'cases', label: '测试用例', description: '管理功能和自动化用例。', group: 'testing' },
  { id: 'automation', label: '接口与场景', description: '管理接口测试和业务场景。', group: 'testing' },
  { id: 'environments', label: '环境管理', description: '维护环境账号、测试参数与服务监控。', group: 'testing' },
  { id: 'execution', label: '测试执行', description: '运行测试并查看报告。', group: 'testing' },
  { id: 'analysis', label: '测试分析', description: '检查测试环境、覆盖与质量。', group: 'testing' },
  { id: 'defects', label: '缺陷', description: '跟踪缺陷和回归范围。', group: 'testing' },
  { id: 'changes', label: '代码变更与评审', description: '审阅代码变更和交付计划。', group: 'development' },
  { id: 'releases', label: '版本计划', description: '按版本查看需求集合、分支归属与合并进度。', group: 'version' },
]

/** Git 管理是工作区级工具页，独立成一级分区，不占「我的工作」的三页。 */
const gitSections: readonly SectionDefinition[] = [
  { id: 'git-env', label: 'Git 管理', description: '检查本机 Git、GitHub CLI、系统代理与登录状态。', group: 'git' },
]

const workspaceSections: readonly SectionDefinition[] = [...projectSections, ...mineSections, ...gitSections]

const domainList: readonly DomainDefinition[] = [
  {
    id: 'workspace',
    key: 'dev-workbench-workspace',
    label: '工作空间',
    description: '从目标开始，发起和跟踪工作，并进入当前项目的专业资产。',
    icon: FolderKanban,
    sections: workspaceSections,
    groups: workspaceGroups,
    sidebar: true,
  },
  {
    id: 'agents',
    key: 'dev-workbench-agent-center',
    label: 'Agent 中心',
    description: '汇总工作区项目的运行状态、需求编队与执行记录，并维护 Agent 团队与规则。',
    icon: Bot,
    sections: [
      { id: 'agent-center', label: '运行总览', description: '查看工作区所有项目的运行状态、需求编队与待处理异常。' },
      { id: 'policy', label: 'Agent 团队', description: '查看工作区团队画布、协作关系与团队规则。' },
      { id: 'capabilities', label: '扩展', description: '查看 Skills、插件、工具及其 used-by。' },
      { id: 'records', label: '执行记录', description: '查看工作台 Agent 执行记录。' },
    ],
    sidebar: true,
  },
  { id: 'settings', key: 'dev-workbench-settings', label: '工作台配置', description: '配置项目数据、解释器与默认项。', icon: Settings2, sections: [{ id: 'config', label: '项目配置', description: '设置项目数据、解释器和默认项。' }], sidebar: true },
]
export const domains: readonly DomainDefinition[] = domainList
export const sidebarDomains: readonly DomainDefinition[] = domains.filter(domain => domain.sidebar)
export const sectionIcons: Partial<Record<SectionId, LucideIcon>> = { home: LayoutDashboard, cockpit: AlertTriangle, 'work-center': ListTodo, 'git-env': GitBranch, projects: FolderKanban, 'project-works': ListTodo, overview: Route, assets: Boxes, docs: FileText, requirements: ClipboardList, feedback: MessageSquarePlus, files: FolderOpen, analysis: ScanSearch, cases: FileCheck2, automation: ListChecks, environments: Boxes, execution: CircleGauge, defects: Bug, proposals: ClipboardList, tasks: ListChecks, changes: GitCompareArrows, releases: GitBranch, capabilities: Bot, 'agent-center': LayoutGrid, policy: Settings2, records: Bot, config: Settings2 }

/** 旧域名继续可解析；新代码只应使用三个当前域。Work 与 Project 的旧域都落到「工作空间」。 */
const domainAliases: Record<string, DomainId> = {
  work: 'workspace', works: 'workspace', home: 'workspace', cockpit: 'workspace', 'work-center': 'workspace',
  projects: 'workspace', 'project-space': 'workspace',
  requirements: 'workspace', plan: 'workspace', testing: 'workspace', delivery: 'workspace',
  runs: 'agents',
  config: 'settings',
}
/** 旧 section 值继续可解析；`work` / `project-work` 已并入工作入口（home），其余是已移除页签的兼容别名。 */
const sectionAliases: Record<string, SectionId> = {
  work: 'home',
  'project-work': 'home',
  'fleet-board': 'agent-center',
  'run-center': 'records',
  migration: 'config',
  preferences: 'config',
}

export function resolveSectionId(section: string): SectionId {
  const target = sectionAliases[section] || section
  for (const domain of domains) { if (domain.sections.some(item => item.id === target)) return target as SectionId }
  return 'home'
}
export function domainDefinition(id: string): DomainDefinition {
  const target = domainAliases[id] || id
  return domains.find(domain => domain.id === target) || domains[0]
}
export function domainOf(section: string): DomainDefinition {
  const resolved = resolveSectionId(section)
  return domains.find(domain => domain.sections.some(item => item.id === resolved)) || domains[0]
}
export function sectionDefinition(section: string): SectionDefinition {
  const resolved = resolveSectionId(section)
  for (const domain of domains) { const found = domain.sections.find(item => item.id === resolved); if (found) return found }
  return domains[0].sections[0]
}
export function needsEnvironment(section: string): boolean {
  return ['analysis', 'cases', 'automation', 'execution', 'defects'].includes(resolveSectionId(section))
}
/** 工作区级页面：不绑定项目，也不应被项目上下文卡住；`policy` 是项目级但自带未选项目空态。 */
export function isWorkspaceWide(section: string): boolean {
  return ['home', 'cockpit', 'work-center', 'git-env', 'agent-center', 'policy', 'projects', 'capabilities', 'records', 'config'].includes(resolveSectionId(section))
}
export function needsProject(section: string): boolean { return !isWorkspaceWide(section) }
/** 旧分组 id 只在解析入口保留；新导航不再出现 delivery 与 defects。 */
const groupAliases: Record<string, SectionGroupId> = { delivery: 'version', defects: 'testing' }

export function resolveGroupId(group: string): SectionGroupId | undefined {
  const target = groupAliases[group] || group
  return workspaceGroups.some(item => item.id === target) ? target as SectionGroupId : undefined
}

/** 分区页签的目标页：取该分区第一个可见页，档案页（hidden）不占页签位次。 */
export function firstGroupSection(group: string): SectionId | undefined {
  const resolved = resolveGroupId(group)
  if (!resolved) return undefined
  for (const domain of domains) {
    const found = domain.sections.find(item => item.group === resolved && !item.hidden)
    if (found) return found.id
  }
  return undefined
}
export function firstSection(domain: string): SectionId {
  return domainDefinition(domain).sections[0].id
}
export interface LegacyPanel { key: string; domain: DomainId; section: SectionId }
export const legacyPanels: readonly LegacyPanel[] = [
  { key: 'dev-workbench', domain: 'workspace', section: 'home' },
  { key: 'dev-workbench-cockpit', domain: 'workspace', section: 'cockpit' },
  { key: 'dev-workbench-home', domain: 'workspace', section: 'home' },
  { key: 'dev-workbench-works', domain: 'workspace', section: 'work-center' },
  { key: 'dev-workbench-work-center', domain: 'workspace', section: 'work-center' },
  { key: 'dev-workbench-work', domain: 'workspace', section: 'home' },
  { key: 'dev-workbench-project-space', domain: 'workspace', section: 'projects' },
  { key: 'dev-workbench-project', domain: 'workspace', section: 'files' },
  { key: 'dev-workbench-dev', domain: 'workspace', section: 'proposals' },
  { key: 'dev-workbench-cases', domain: 'workspace', section: 'cases' },
  { key: 'dev-workbench-automation', domain: 'workspace', section: 'automation' },
  { key: 'dev-workbench-execution', domain: 'workspace', section: 'execution' },
  { key: 'dev-workbench-reports', domain: 'workspace', section: 'execution' },
  { key: 'dev-workbench-defects', domain: 'workspace', section: 'defects' },
  { key: 'dev-workbench-changes', domain: 'workspace', section: 'changes' },
  { key: 'dev-workbench-environments', domain: 'workspace', section: 'environments' },
  { key: 'dev-workbench-run-center', domain: 'agents', section: 'records' },
  { key: 'dev-workbench-agents', domain: 'agents', section: 'records' },
  { key: 'dev-workbench-config', domain: 'settings', section: 'config' },
]
/** `main` 槽位按 key 唯一注册：域已占用的 key 不再重复注册，旧深链仍由 legacyTarget 解析。 */
export const registeredLegacyPanels: readonly LegacyPanel[] = legacyPanels.filter(panel => !domains.some(domain => domain.key === panel.key))
export function legacyTarget(key: string): LegacyPanel | undefined { return legacyPanels.find(panel => panel.key === key) }
export function panelKey(target: SectionId | DomainId | string): string {
  if (domains.some(domain => domain.id === target)) return domainDefinition(target).key
  return domainOf(target).key
}
export function pageDefinition(section: SectionId): SectionDefinition { return sectionDefinition(section) }
