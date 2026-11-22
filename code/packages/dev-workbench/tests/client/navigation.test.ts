import { describe, expect, it } from 'vitest'
import { domainDefinition, domainOf, domains, firstSection, isWorkspaceWide, legacyPanels, legacyTarget, needsEnvironment, needsProject, pageDefinition, panelKey, projectGroups, sectionDefinition, sidebarDomains } from '../../src/client/navigation.js'
import type { DomainId, SectionId } from '../../src/client/navigation.js'

describe('work-first navigation contract', () => {
  it('orders six business entries and keeps the SuperAgent host entry separate', () => {
    expect(domains.map(domain => domain.id)).toEqual(['home', 'works', 'projects', 'agents', 'runs', 'settings'])
    expect(domains.map(domain => domain.label)).toEqual(['工作首页', '工作任务', '项目空间', 'Agent 中心', '运行中心', '设置与治理'])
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
    for (const section of ['home', 'work-center', 'projects', 'capabilities', 'policy', 'run-center', 'agents', 'config', 'migration', 'preferences'] as const) expect(isWorkspaceWide(section)).toBe(true)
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

  it('maps current and compatibility targets to current panel keys', () => {
    expect(panelKey('home')).toBe('dev-workbench-home')
    expect(panelKey('work-center')).toBe('dev-workbench-works')
    expect(panelKey('files')).toBe('dev-workbench-project-space')
    expect(panelKey('config')).toBe('dev-workbench-settings')
    expect(sectionDefinition('cockpit')).toMatchObject({ id: 'home' })
    expect(sectionDefinition('unknown' as SectionId)).toMatchObject({ id: 'home' })
    expect(firstSection('cockpit' as DomainId)).toBe('home')
  })
})
