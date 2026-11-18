import { describe, expect, it } from 'vitest'
import {
  domainDefinition, domainOf, domains, firstSection, isWorkspaceWide, legacyPanels, legacyTarget, needsEnvironment, needsProject, pageDefinition, panelKey, sectionDefinition, sidebarDomains,
} from '../../src/client/navigation.js'
import type { DomainId, SectionId } from '../../src/client/navigation.js'

const SECTIONS: Record<DomainId, SectionId[]> = {
  // 驾驶舱：前两页是「我的工作」与「项目总览」，后四页是并入的项目档案，只从总览下钻。
  cockpit: ['cockpit', 'projects', 'overview', 'assets', 'work', 'project-works'],
  'work-center': ['work-center'],
  requirements: ['requirements', 'docs', 'files', 'feedback'],
  plan: ['proposals', 'tasks'],
  testing: ['cases', 'analysis', 'automation', 'execution', 'defects'],
  delivery: ['changes'],
  agents: ['agents'],
  config: ['config'],
}

describe('work domain navigation contract', () => {
  it('orders the domains along the delivery flow and keeps stable panel keys', () => {
    expect(domains.map(domain => domain.id)).toEqual(['cockpit', 'work-center', 'requirements', 'plan', 'testing', 'delivery', 'agents', 'config'])
    expect(domains.map(domain => domain.key)).toEqual([
      'dev-workbench-cockpit', 'dev-workbench-work-center', 'dev-workbench-requirements', 'dev-workbench-plan',
      'dev-workbench-testing', 'dev-workbench-delivery', 'dev-workbench-agents', 'dev-workbench-config',
    ])
    expect(domains.map(domain => domain.label)).toEqual(['驾驶舱', '工作中心', '需求', '方案', '测试', '交付', 'Agent 执行记录', '项目配置'])
    for (const domain of domains) expect(domain.icon).toBeTruthy()
  })

  it('keeps five sidebar entries and moves config plus records out of the sidebar', () => {
    expect(sidebarDomains.map(domain => domain.id)).toEqual(['cockpit', 'work-center', 'requirements', 'plan', 'testing', 'delivery'])
    expect(domains.filter(domain => !domain.sidebar).map(domain => domain.id)).toEqual(['agents', 'config'])
  })

  it('orders subsections by the work a tester does inside the domain', () => {
    for (const domain of domains) expect(domain.sections.map(section => section.id)).toEqual(SECTIONS[domain.id])
    expect(domainDefinition('cockpit').sections.map(section => section.label)).toEqual(['我的工作', '项目总览', '产品生命线', '共同资产', '工作任务', '关联工作'])
    expect(domainDefinition('requirements').sections.map(section => section.label)).toEqual(['需求', '产品文档', '项目资料', '问题'])
    expect(domainDefinition('plan').sections.map(section => section.label)).toEqual(['方案', '开发任务'])
    expect(domainDefinition('testing').sections.map(section => section.label)).toEqual(['测试用例', '测试分析', '接口与场景', '测试执行', '缺陷'])
    expect(domainDefinition('delivery').sections.map(section => section.label)).toEqual(['代码变更与评审'])
  })

  it('resolves every subsection back to its owning domain', () => {
    for (const [domain, sections] of Object.entries(SECTIONS)) {
      for (const section of sections) expect(domainOf(section).id).toBe(domain)
    }
    expect(sectionDefinition('docs')).toMatchObject({ id: 'docs', label: '产品文档' })
    expect(sectionDefinition('feedback')).toMatchObject({ id: 'feedback', label: '问题' })
    expect(pageDefinition('changes')).toMatchObject({ id: 'changes', label: '代码变更与评审' })
    expect(firstSection('testing')).toBe('cases')
    expect(firstSection('plan')).toBe('proposals')
    expect(firstSection('requirements')).toBe('requirements')
    expect(firstSection('config')).toBe('config')
    expect(firstSection('cockpit')).toBe('cockpit')
  })

  it('keeps only workspace wide sections out of the project scoped navigation', () => {
    expect(domainDefinition('cockpit').sections).toHaveLength(6)
    for (const section of ['cockpit', 'work-center', 'projects', 'config', 'agents'] as const) expect(isWorkspaceWide(section)).toBe(true)
    for (const section of ['project-works', 'overview', 'assets', 'work', 'docs', 'requirements', 'feedback', 'files', 'cases', 'analysis', 'automation', 'execution', 'defects', 'proposals', 'tasks', 'changes'] as const) expect(isWorkspaceWide(section)).toBe(false)
    for (const section of ['cockpit', 'work-center', 'projects', 'config', 'agents'] as const) expect(needsProject(section)).toBe(false)
    for (const section of ['project-works', 'overview', 'assets', 'work', 'files', 'requirements', 'proposals', 'cases', 'changes'] as const) expect(needsProject(section)).toBe(true)
    // 档案页只从「项目总览」下钻，不占页签位次。
    for (const section of ['project-works', 'overview', 'assets', 'work'] as const) expect(sectionDefinition(section).hidden).toBe(true)
    for (const section of ['cockpit', 'projects'] as const) expect(sectionDefinition(section).hidden).toBeUndefined()
  })

  it('falls back to the first section instead of returning undefined for unknown ids', () => {
    expect(sectionDefinition('unknown' as SectionId)).toMatchObject({ id: 'cockpit' })
  })

  it('exposes an environment selector only for sections that read an environment', () => {
    for (const section of ['analysis', 'cases', 'automation', 'execution', 'defects'] as const) expect(needsEnvironment(section)).toBe(true)
    for (const section of ['cockpit', 'projects', 'overview', 'assets', 'work', 'docs', 'requirements', 'feedback', 'files', 'proposals', 'tasks', 'changes', 'agents', 'config'] as const) {
      expect(needsEnvironment(section)).toBe(false)
    }
  })

  it('keeps saved legacy panel keys resolvable and never shadows a live domain key', () => {
    expect(legacyTarget('dev-workbench')).toMatchObject({ domain: 'cockpit', section: 'cockpit' })
    // 原「项目」域已并入驾驶舱，旧入口落到产品生命线。
    expect(legacyTarget('dev-workbench-project-space')).toMatchObject({ domain: 'cockpit', section: 'overview' })
    expect(legacyTarget('dev-workbench-project')).toMatchObject({ domain: 'requirements', section: 'files' })
    expect(legacyTarget('dev-workbench-dev')).toMatchObject({ domain: 'plan', section: 'proposals' })
    expect(legacyTarget('dev-workbench-cases')).toMatchObject({ domain: 'testing', section: 'cases' })
    expect(legacyTarget('dev-workbench-automation')).toMatchObject({ domain: 'testing', section: 'automation' })
    expect(legacyTarget('dev-workbench-execution')).toMatchObject({ domain: 'testing', section: 'execution' })
    expect(legacyTarget('dev-workbench-reports')).toMatchObject({ domain: 'testing', section: 'execution' })
    expect(legacyTarget('dev-workbench-defects')).toMatchObject({ domain: 'testing', section: 'defects' })
    expect(legacyTarget('dev-workbench-changes')).toMatchObject({ domain: 'delivery', section: 'changes' })
    expect(legacyTarget('dev-workbench-environments')).toMatchObject({ domain: 'testing', section: 'analysis', openEnvironment: true })
    expect(legacyTarget('dev-workbench-testing')).toBeUndefined()
    // 旧别名不能占用仍在使用的域 key，否则同一 main key 会被注册两次。
    const domainKeys = new Set(domains.map(domain => domain.key))
    for (const panel of legacyPanels) expect(domainKeys.has(panel.key)).toBe(false)
    expect(new Set(legacyPanels.map(panel => panel.key)).size).toBe(legacyPanels.length)
    for (const panel of legacyPanels) expect(domainDefinition(panel.domain).sections.some(section => section.id === panel.section)).toBe(true)
  })

  it('maps a navigation target to the panel key that hosts it', () => {
    expect(panelKey('files')).toBe('dev-workbench-requirements')
    expect(panelKey('cockpit')).toBe('dev-workbench-cockpit')
    expect(panelKey('projects')).toBe('dev-workbench-cockpit')
    expect(panelKey('overview')).toBe('dev-workbench-cockpit')
    expect(panelKey('assets')).toBe('dev-workbench-cockpit')
    expect(panelKey('work')).toBe('dev-workbench-cockpit')
    expect(panelKey('feedback')).toBe('dev-workbench-requirements')
    expect(panelKey('requirements')).toBe('dev-workbench-requirements')
    expect(panelKey('docs')).toBe('dev-workbench-requirements')
    expect(panelKey('proposals')).toBe('dev-workbench-plan')
    expect(panelKey('tasks')).toBe('dev-workbench-plan')
    expect(panelKey('execution')).toBe('dev-workbench-testing')
    expect(panelKey('changes')).toBe('dev-workbench-delivery')
    expect(panelKey('config')).toBe('dev-workbench-config')
  })
})
