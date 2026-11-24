import { describe, expect, it } from 'vitest'
import { domainDefinition, domainOf, domains, firstGroupSection, firstSection, isWorkspaceWide, legacyPanels, legacyTarget, needsEnvironment, needsProject, pageDefinition, panelKey, projectGroups, registeredLegacyPanels, sectionDefinition, sidebarDomains } from '../../src/client/navigation.js'
import type { DomainId, SectionId } from '../../src/client/navigation.js'

describe('work-first navigation contract', () => {
  it('orders six business entries and keeps the SuperAgent host entry separate', () => {
    expect(domains.map(domain => domain.id)).toEqual(['home', 'works', 'projects', 'agents', 'runs', 'settings'])
    expect(domains.map(domain => domain.label)).toEqual(['工作首页', '工作任务', '项目空间', 'Agent 中心', '运行中心', '工作台配置'])
    expect(sidebarDomains.map(domain => domain.id)).toEqual(['home', 'works', 'projects', 'agents', 'runs', 'settings'])
    expect(domains.every(domain => domain.sidebar)).toBe(true)
  })

  it('defines the six project groups and keeps the tester pages together', () => {
    expect(projectGroups.map(group => group.label)).toEqual(['概览', '需求', '方案与开发', '测试', '缺陷', '交付'])
    expect(domainDefinition('projects').sections.filter(section => section.group === 'testing').map(section => section.label)).toEqual(['测试用例', '接口与场景', '测试执行', '测试分析'])
    expect(firstSection('projects')).toBe('projects')
  })

  it('resolves project sections to the project-space domain', () => {
    for (const section of ['requirements', 'docs', 'files', 'feedback', 'proposals', 'tasks', 'cases', 'automation', 'execution', 'analysis', 'defects', 'changes'] as const) {
      expect(domainOf(section).id).toBe('projects')
    }
    expect(sectionDefinition('docs')).toMatchObject({ id: 'docs', label: '产品文档' })
    expect(pageDefinition('changes')).toMatchObject({ id: 'changes', label: '代码变更与评审' })
  })

  it('marks global sections and environment-bound test sections', () => {
    for (const section of ['home', 'work-center', 'projects', 'capabilities', 'fleet-board', 'run-center', 'records', 'config', 'migration', 'preferences'] as const) expect(isWorkspaceWide(section)).toBe(true)
    // 团队与规则承载项目策略：必须是项目级页面，工具栏才会出现项目选择器。
    expect(needsProject('policy')).toBe(true)
    expect(needsProject('capabilities')).toBe(false)
    for (const section of ['cases', 'analysis', 'automation', 'execution', 'defects'] as const) expect(needsEnvironment(section)).toBe(true)
    expect(needsProject('cases')).toBe(true)
    expect(needsProject('work-center')).toBe(false)
  })

  it('keeps legacy keys resolvable to new domains', () => {
    expect(legacyTarget('dev-workbench')).toMatchObject({ domain: 'home', section: 'home' })
    expect(legacyTarget('dev-workbench-cockpit')).toMatchObject({ domain: 'home', section: 'home' })
    expect(legacyTarget('dev-workbench-work-center')).toMatchObject({ domain: 'works', section: 'work-center' })
    expect(legacyTarget('dev-workbench-project')).toMatchObject({ domain: 'projects', section: 'files' })
    expect(legacyTarget('dev-workbench-testing')).toBeUndefined()
    expect(new Set(legacyPanels.map(panel => panel.key)).size).toBe(legacyPanels.length)
    for (const panel of legacyPanels) expect(domainDefinition(panel.domain).sections.some(section => section.id === panel.section)).toBe(true)
  })

  it('registers every main panel key exactly once', () => {
    // `main` 槽位按 key 唯一注册；域 key 与旧 key 撞车会使整套侧栏注册失败（DSH rc5 抛错而非遮蔽）。
    const domainKeys = new Set(domains.map(domain => domain.key))
    expect(registeredLegacyPanels.every(panel => !domainKeys.has(panel.key))).toBe(true)
    expect(legacyTarget('dev-workbench-project-space')).toMatchObject({ domain: 'projects', section: 'projects' })
    const keys = [...domains.map(domain => domain.key), ...registeredLegacyPanels.map(panel => panel.key)]
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('maps current and compatibility targets to current panel keys', () => {
    expect(panelKey('home')).toBe('dev-workbench-home')
    expect(panelKey('work-center')).toBe('dev-workbench-works')
    expect(panelKey('files')).toBe('dev-workbench-project-space')
    expect(panelKey('config')).toBe('dev-workbench-settings')
    expect(sectionDefinition('cockpit')).toMatchObject({ id: 'home' })
    expect(sectionDefinition('unknown' as SectionId)).toMatchObject({ id: 'home' })
    expect(firstSection('cockpit' as DomainId)).toBe('home')
  })

  it('points each project group at its first visible page', () => {
    // 分区页签落到可见页：概览必须先到「项目总览」，不能直接进档案页（产品生命线）。
    expect(firstGroupSection('overview')).toBe('projects')
    expect(firstGroupSection('requirements')).toBe('requirements')
    expect(firstGroupSection('development')).toBe('proposals')
    expect(firstGroupSection('testing')).toBe('cases')
    expect(firstGroupSection('defects')).toBe('defects')
    expect(firstGroupSection('delivery')).toBe('changes')
    expect(sectionDefinition('projects')).toMatchObject({ label: '项目总览', group: 'overview' })
    // 运行中心与工作台配置的首个子页不再和一级入口同名，标题行不会出现重复文案。
    expect(sectionDefinition('run-center').label).toBe('运行诊断')
    expect(sectionDefinition('records').label).toBe('执行记录')
    expect(domainDefinition('settings').sections.map(section => section.label)).toEqual(['项目配置', '迁移与对账', '界面偏好'])
  })
})
