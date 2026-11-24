import { Bot, Boxes, Bug, CircleGauge, ClipboardList, FileCheck2, FileText, FlaskConical, FolderKanban, FolderOpen, GitCompareArrows, LayoutDashboard, LayoutGrid, ListChecks, ListTodo, MessageSquarePlus, Route, ScanSearch, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** 工作优先的一级入口；专业能力归入项目空间，SuperAgent 主控由宿主侧栏独立注册。 */
export type DomainId = 'home' | 'works' | 'projects' | 'agents' | 'runs' | 'settings' | 'cockpit' | 'work-center' | 'requirements' | 'plan' | 'testing' | 'delivery'
export type ProjectGroupId = 'overview' | 'requirements' | 'development' | 'testing' | 'defects' | 'delivery'
export type SectionId = 'home' | 'cockpit' | 'work-center' | 'projects' | 'project-works' | 'overview' | 'assets' | 'work' | 'docs' | 'requirements' | 'feedback' | 'files' | 'analysis' | 'cases' | 'automation' | 'execution' | 'defects' | 'proposals' | 'tasks' | 'ui-design-assets' | 'changes' | 'capabilities' | 'policy' | 'fleet-board' | 'run-center' | 'records' | 'config' | 'migration' | 'preferences'

export interface SectionDefinition { id: SectionId; label: string; description: string; hidden?: boolean; group?: ProjectGroupId }
export interface DomainDefinition { id: DomainId; key: string; label: string; description: string; icon: LucideIcon; sections: readonly SectionDefinition[]; sidebar: boolean }

const projectSections: readonly SectionDefinition[] = [
  { id: 'projects', label: '项目总览', description: '跨项目查看项目状态与待处理事项。', group: 'overview' },
  { id: 'overview', label: '产品生命线', description: '查看项目阶段、资产关系和下一步。', hidden: true, group: 'overview' },
  { id: 'project-works', label: '关联工作', description: '查看当前项目关联的工作任务。', hidden: true, group: 'overview' },
  { id: 'assets', label: '共同资产', description: '查看项目资产关系和缺口。', hidden: true, group: 'overview' },
  { id: 'work', label: '工作入口', description: '从项目上下文发起工作。', hidden: true, group: 'overview' },
  { id: 'requirements', label: '需求', description: '管理需求和需求关联。', group: 'requirements' },
  { id: 'docs', label: '产品文档', description: '浏览项目产品文档。', group: 'requirements' },
  { id: 'files', label: '项目资料', description: '管理项目资料。', group: 'requirements' },
  { id: 'feedback', label: '问题', description: '记录和处理项目问题。', group: 'requirements' },
  { id: 'proposals', label: '方案', description: '审阅技术方案。', group: 'development' },
  { id: 'tasks', label: '开发任务', description: '查看开发任务投影。', group: 'development' },
  { id: 'ui-design-assets', label: '设计资产', description: '查看项目已批准的 UI 设计基线。', group: 'development' },
  { id: 'cases', label: '测试用例', description: '管理功能和自动化用例。', group: 'testing' },
  { id: 'automation', label: '接口与场景', description: '管理接口测试和业务场景。', group: 'testing' },
  { id: 'execution', label: '测试执行', description: '运行测试并查看报告。', group: 'testing' },
  { id: 'analysis', label: '测试分析', description: '检查测试环境、覆盖与质量。', group: 'testing' },
  { id: 'defects', label: '缺陷', description: '跟踪缺陷和回归范围。', group: 'defects' },
  { id: 'changes', label: '代码变更与评审', description: '审阅代码变更和交付计划。', group: 'delivery' },
]
export const projectGroups: readonly { id: ProjectGroupId; label: string }[] = [
  { id: 'overview', label: '概览' }, { id: 'requirements', label: '需求' }, { id: 'development', label: '方案与开发' },
  { id: 'testing', label: '测试' }, { id: 'defects', label: '缺陷' }, { id: 'delivery', label: '交付' },
]

const domainList: readonly DomainDefinition[] = [
  { id: 'home', key: 'dev-workbench-home', label: '工作首页', description: '从目标开始，查看待我决定、进行中、阻塞和最近成果。', icon: LayoutDashboard, sections: [{ id: 'home', label: '工作首页', description: '发起和跟踪工作。' }], sidebar: true },
  { id: 'works', key: 'dev-workbench-works', label: '工作任务', description: '管理所有任务的计划、执行、成果和验收。', icon: ListTodo, sections: [{ id: 'work-center', label: '工作任务', description: '查看和创建任务。' }], sidebar: true },
  { id: 'projects', key: 'dev-workbench-project-space', label: '项目空间', description: '进入项目背景、专业资产和关联工作。', icon: FolderKanban, sections: projectSections, sidebar: true },
  { id: 'agents', key: 'dev-workbench-agent-center', label: 'Agent 中心', description: '查看能力目录、团队运行现状与项目策略，并在此修改运行配置。', icon: Bot, sections: [{ id: 'capabilities', label: '能力目录', description: '查看可用 Agent、工具和测试能力及其来源。' }, { id: 'policy', label: '团队与规则', description: '查看团队运行现状、项目策略与提示词版本。' }, { id: 'fleet-board', label: '全局看板', description: '汇总各项目 SuperAgent 看板与任务协作图。' }], sidebar: true },
  { id: 'runs', key: 'dev-workbench-run-center', label: '运行中心', description: '查看 Agent 运行、执行记录、日志和恢复。', icon: CircleGauge, sections: [{ id: 'records', label: '执行记录', description: '查看工作台 Agent 执行记录。' }, { id: 'run-center', label: '运行诊断', description: '查看运行诊断和恢复操作。' }], sidebar: true },
  { id: 'settings', key: 'dev-workbench-settings', label: '工作台配置', description: '配置项目数据、迁移对账与界面偏好。', icon: Settings2, sections: [{ id: 'config', label: '项目配置', description: '设置项目数据、解释器和默认项。' }, { id: 'migration', label: '迁移与对账', description: '查看迁移 rehearsal 和差异。' }, { id: 'preferences', label: '界面偏好', description: '固定专业台和个人导航偏好。' }], sidebar: true },
]
export const domains: readonly DomainDefinition[] = domainList
export const sidebarDomains: readonly DomainDefinition[] = domains.filter(domain => domain.sidebar)
export const sectionIcons: Partial<Record<SectionId, LucideIcon>> = { home: LayoutDashboard, 'work-center': ListTodo, projects: FolderKanban, 'project-works': ListTodo, overview: Route, assets: Boxes, work: ListTodo, docs: FileText, requirements: ClipboardList, feedback: MessageSquarePlus, files: FolderOpen, analysis: ScanSearch, cases: FileCheck2, automation: ListChecks, execution: CircleGauge, defects: Bug, proposals: ClipboardList, tasks: ListChecks, changes: GitCompareArrows, capabilities: Bot, policy: Settings2, 'fleet-board': LayoutGrid, 'run-center': CircleGauge, records: Bot, config: Settings2, migration: Route, preferences: Settings2 }
export function domainDefinition(id: DomainId): DomainDefinition {
  const aliases: Record<string, DomainId> = { cockpit: 'home', 'work-center': 'works', requirements: 'projects', plan: 'projects', testing: 'projects', delivery: 'projects', config: 'settings' }
  return domains.find(domain => domain.id === (aliases[id] || id)) || domainDefinition('home')
}
export function domainOf(section: SectionId): DomainDefinition {
  const aliases: Record<string, DomainId> = { cockpit: 'home', 'work-center': 'works', requirements: 'projects', plan: 'projects', testing: 'projects', delivery: 'projects', config: 'settings' }
  const target = aliases[section]
  if (target) return domainDefinition(target)
  return domains.find(domain => domain.sections.some(item => item.id === section)) || domainDefinition('home')
}
export function sectionDefinition(section: SectionId): SectionDefinition {
  const aliases: Record<string, SectionId> = { cockpit: 'home' }
  const target = aliases[section] || section
  for (const domain of domains) { const found = domain.sections.find(item => item.id === target); if (found) return found }
  return domainDefinition('home').sections[0]
}
export function needsEnvironment(section: SectionId): boolean { return section === 'analysis' || section === 'cases' || section === 'automation' || section === 'execution' || section === 'defects' }
/** 工作区级页面：不绑定项目，也不应被项目上下文卡住。团队与规则含项目策略，必须显示项目选择器。 */
export function isWorkspaceWide(section: SectionId): boolean { return ['home', 'work-center', 'projects', 'capabilities', 'fleet-board', 'run-center', 'records', 'config', 'migration', 'preferences'].includes(section) }
export function needsProject(section: SectionId): boolean { return !isWorkspaceWide(section) }
/** 分区页签的目标页：取该分区第一个可见页，档案页（hidden）不占页签位次。 */
export function firstGroupSection(group: ProjectGroupId): SectionId | undefined {
  return domainDefinition('projects').sections.find(item => item.group === group && !item.hidden)?.id
}
export function firstSection(domain: DomainId): SectionId {
  const aliases: Record<string, DomainId> = { cockpit: 'home', 'work-center': 'works', requirements: 'projects', plan: 'projects', testing: 'projects', delivery: 'projects', config: 'settings' }
  return domainDefinition(aliases[domain] || domain).sections[0].id
}
export interface LegacyPanel { key: string; domain: DomainId; section: SectionId; openEnvironment?: boolean }
export const legacyPanels: readonly LegacyPanel[] = [
  { key: 'dev-workbench', domain: 'home', section: 'home' }, { key: 'dev-workbench-cockpit', domain: 'home', section: 'home' }, { key: 'dev-workbench-work-center', domain: 'works', section: 'work-center' }, { key: 'dev-workbench-project-space', domain: 'projects', section: 'projects' }, { key: 'dev-workbench-project', domain: 'projects', section: 'files' }, { key: 'dev-workbench-dev', domain: 'projects', section: 'proposals' }, { key: 'dev-workbench-cases', domain: 'projects', section: 'cases' }, { key: 'dev-workbench-automation', domain: 'projects', section: 'automation' }, { key: 'dev-workbench-execution', domain: 'projects', section: 'execution' }, { key: 'dev-workbench-reports', domain: 'projects', section: 'execution' }, { key: 'dev-workbench-defects', domain: 'projects', section: 'defects' }, { key: 'dev-workbench-changes', domain: 'projects', section: 'changes' }, { key: 'dev-workbench-environments', domain: 'projects', section: 'analysis', openEnvironment: true }, { key: 'dev-workbench-agents', domain: 'runs', section: 'records' }, { key: 'dev-workbench-config', domain: 'settings', section: 'config' },
]
/** `main` 槽位按 key 唯一注册：域已占用的 key 不再重复注册，旧深链仍由 legacyTarget 解析。 */
export const registeredLegacyPanels: readonly LegacyPanel[] = legacyPanels.filter(panel => !domains.some(domain => domain.key === panel.key))
export function legacyTarget(key: string): LegacyPanel | undefined { return legacyPanels.find(panel => panel.key === key) }
export function panelKey(target: SectionId | DomainId): string { return domains.some(domain => domain.id === target) ? domainDefinition(target as DomainId).key : domainOf(target as SectionId).key }
export function pageDefinition(section: SectionId): SectionDefinition { return sectionDefinition(section) }
