import { describe, expect, it } from 'vitest'
import {
  domainDefinition, domainOf, domains, firstSection, isWorkspaceWide, legacyPanels, legacyTarget, needsEnvironment, pageDefinition, panelKey, sectionDefinition,
} from '../../src/client/navigation.js'
import type { DomainId, SectionId } from '../../src/client/navigation.js'

const SECTIONS: Record<DomainId, SectionId[]> = {
  cockpit: ['cockpit'],
  project: ['overview', 'docs', 'requirements', 'feedback', 'files'],
  testing: ['analysis', 'cases', 'automation', 'execution', 'defects'],
  dev: ['proposals', 'tasks', 'changes'],
  agents: ['agents'],
  config: ['config'],
}

describe('work domain navigation contract', () => {
  it('keeps one sidebar entry per work domain with stable panel keys', () => {
    expect(domains.map(domain => domain.id)).toEqual(['cockpit', 'project', 'testing', 'dev', 'agents', 'config'])
    expect(domains.map(domain => domain.key)).toEqual([
      'dev-workbench-cockpit', 'dev-workbench-project', 'dev-workbench-testing', 'dev-workbench-dev', 'dev-workbench-agents', 'dev-workbench-config',
    ])
    expect(domains.map(domain => domain.label)).toEqual(['工作驾驶舱', '项目管理', '测试管理', '研发管理', 'Agent 执行记录', '项目配置'])
    for (const domain of domains) expect(domain.icon).toBeTruthy()
  })

  it('orders subsections by the work a tester does inside the domain', () => {
    for (const domain of domains) expect(domain.sections.map(section => section.id)).toEqual(SECTIONS[domain.id])
    expect(domainDefinition('project').sections.map(section => section.label)).toEqual(['项目概览', '产品文档', '需求列表', '问题反馈', '文件管理'])
    expect(domainDefinition('testing').sections.map(section => section.label)).toEqual(['测试分析', '测试用例', '接口与场景', '测试执行', '缺陷管理'])
    expect(domainDefinition('dev').sections.map(section => section.label)).toEqual(['技术方案', '开发任务', '代码变更与 Review'])
  })

  it('resolves every subsection back to its owning domain', () => {
    for (const [domain, sections] of Object.entries(SECTIONS)) {
      for (const section of sections) expect(domainOf(section).id).toBe(domain)
    }
    expect(sectionDefinition('docs')).toMatchObject({ id: 'docs', label: '产品文档' })
    expect(sectionDefinition('feedback')).toMatchObject({ id: 'feedback', label: '问题反馈' })
    expect(pageDefinition('changes')).toMatchObject({ id: 'changes', label: '代码变更与 Review' })
    expect(firstSection('testing')).toBe('analysis')
    expect(firstSection('config')).toBe('config')
    expect(firstSection('cockpit')).toBe('cockpit')
  })

  it('keeps the cockpit entry workspace wide and out of the project scoped navigation', () => {
    expect(domainDefinition('cockpit').sections).toHaveLength(1)
    expect(isWorkspaceWide('cockpit')).toBe(true)
    for (const section of ['overview', 'requirements', 'cases', 'agents', 'config'] as const) expect(isWorkspaceWide(section)).toBe(false)
  })

  it('falls back to the first section instead of returning undefined for unknown ids', () => {
    expect(sectionDefinition('unknown' as SectionId)).toMatchObject({ id: 'cockpit' })
  })

  it('exposes an environment selector only for sections that read an environment', () => {
    for (const section of ['analysis', 'cases', 'automation', 'execution'] as const) expect(needsEnvironment(section)).toBe(true)
    for (const section of ['cockpit', 'overview', 'docs', 'requirements', 'feedback', 'files', 'defects', 'proposals', 'tasks', 'changes', 'agents', 'config'] as const) {
      expect(needsEnvironment(section)).toBe(false)
    }
  })

  it('keeps saved legacy panel keys resolvable to the new domains', () => {
    expect(legacyTarget('dev-workbench')).toMatchObject({ domain: 'project', section: 'overview' })
    expect(legacyTarget('dev-workbench-requirements')).toMatchObject({ domain: 'project', section: 'requirements' })
    expect(legacyTarget('dev-workbench-cases')).toMatchObject({ domain: 'testing', section: 'cases' })
    expect(legacyTarget('dev-workbench-automation')).toMatchObject({ domain: 'testing', section: 'automation' })
    expect(legacyTarget('dev-workbench-execution')).toMatchObject({ domain: 'testing', section: 'execution' })
    expect(legacyTarget('dev-workbench-reports')).toMatchObject({ domain: 'testing', section: 'execution' })
    expect(legacyTarget('dev-workbench-defects')).toMatchObject({ domain: 'testing', section: 'defects' })
    expect(legacyTarget('dev-workbench-changes')).toMatchObject({ domain: 'dev', section: 'changes' })
    expect(legacyTarget('dev-workbench-environments')).toMatchObject({ domain: 'testing', section: 'analysis', openEnvironment: true })
    expect(legacyTarget('dev-workbench-testing')).toBeUndefined()
    expect(new Set(legacyPanels.map(panel => panel.key)).size).toBe(legacyPanels.length)
    for (const panel of legacyPanels) expect(domainDefinition(panel.domain).sections.some(section => section.id === panel.section)).toBe(true)
  })

  it('maps a navigation target to the panel key that hosts it', () => {
    expect(panelKey('project')).toBe('dev-workbench-project')
    expect(panelKey('docs')).toBe('dev-workbench-project')
    expect(panelKey('execution')).toBe('dev-workbench-testing')
    expect(panelKey('tasks')).toBe('dev-workbench-dev')
    expect(panelKey('config')).toBe('dev-workbench-config')
  })
})
