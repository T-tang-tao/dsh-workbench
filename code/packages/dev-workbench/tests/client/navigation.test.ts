import { describe, expect, it } from 'vitest'
import type { SectionGroupId } from '../../src/client/navigation.js'
import { navigationTabTarget, domainDefinition, domainOf, domains, firstGroupSection, firstSection, isWorkspaceWide, legacyPanels, legacyTarget, needsEnvironment, needsProject, pageDefinition, panelKey, registeredLegacyPanels, resolveSectionId, sectionDefinition, sidebarDomains, workspaceGroups } from '../../src/client/navigation.js'

describe('work-first navigation contract', () => {
  it('orders three business entries and keeps the SuperAgent host entry separate', () => {
    expect(domains.map(domain => domain.id)).toEqual(['workspace', 'agents', 'settings'])
    expect(domains.map(domain => domain.label)).toEqual(['工作空间', 'Agent 中心', '工作台配置'])
    expect(sidebarDomains.map(domain => domain.id)).toEqual(['workspace', 'agents', 'settings'])
    expect(domains.every(domain => domain.sidebar)).toBe(true)
  })

  it('puts the two work scopes in one entry: 概览 then 我的工作 and the project partitions', () => {
    expect(workspaceGroups.map(group => group.label)).toEqual(['概览', '我的工作', '版本', '需求', '文档', '研发', '测试', 'Git 管理'])
    expect(domainDefinition('workspace').sections.filter(section => section.group === 'mine').map(section => section.label)).toEqual(['待我决定', '任务', '工作入口'])
    expect(firstSection('workspace')).toBe('projects')
  })

  it('keeps the project partitions and the tester pages together inside the workspace', () => {
    expect(domainDefinition('workspace').sections.filter(section => section.group === 'testing').map(section => section.label)).toEqual(['测试用例', '接口与场景', '环境管理', '测试执行', '测试分析', '缺陷'])
    expect(firstGroupSection('mine')).toBe('cockpit')
    expect(firstGroupSection('overview')).toBe('projects')
  })

  it('places pages by plan container, asset type and professional domain', () => {
    const labels = (group: SectionGroupId) => domainDefinition('workspace').sections
      .filter(section => section.group === group && !section.hidden)
      .map(section => section.label)
    expect(labels('version')).toEqual(['版本计划'])
    expect(labels('requirements')).toEqual(['需求', '问题'])
    expect(labels('documents')).toEqual(['产品文档', '项目资料'])
    expect(labels('development')).toEqual(['方案', '开发任务', '设计资产', '代码变更与评审'])
    expect(labels('testing')).toEqual(['测试用例', '接口与场景', '环境管理', '测试执行', '测试分析', '缺陷'])
  })

  it('resolves legacy group ids only at the navigation entry', () => {
    expect(firstGroupSection('delivery')).toBe('releases')
    expect(firstGroupSection('defects')).toBe('cases')
    expect(firstGroupSection('unknown')).toBeUndefined()
  })

  it('keeps section deep links unchanged', () => {
    for (const section of ['releases', 'requirements', 'feedback', 'docs', 'files', 'proposals', 'tasks', 'ui-design-assets', 'changes', 'cases', 'automation', 'environments', 'execution', 'analysis', 'defects'] as const) {
      expect(resolveSectionId(section)).toBe(section)
    }
  })

  it('keeps only the project overview visible in the overview partition', () => {
    const overview = domainDefinition('workspace').sections.filter(section => section.group === 'overview')
    expect(overview.filter(section => !section.hidden).map(section => section.label)).toEqual(['项目总览'])
    expect(sectionDefinition('project-work')).toMatchObject({ id: 'home', label: '工作入口', group: 'mine' })
  })

  it('keeps three work tabs and four Agent-center tabs', () => {
    expect(domainDefinition('workspace').sections.filter(section => section.group === 'mine').map(section => section.label)).toEqual(['待我决定', '任务', '工作入口'])
    expect(domainDefinition('agents').sections.map(section => section.label)).toEqual(['运行总览', 'Agent 团队', '扩展', '执行记录'])
    expect(domainDefinition('settings').sections.map(section => section.label)).toEqual(['项目配置'])
  })

  it('resolves every workbench section to the workspace or its own domain', () => {
    for (const section of ['home', 'cockpit', 'work-center', 'projects', 'requirements', 'docs', 'files', 'feedback', 'proposals', 'tasks', 'cases', 'automation', 'environments', 'execution', 'analysis', 'defects', 'changes', 'project-work'] as const) {
      expect(domainOf(section).id).toBe('workspace')
    }
    expect(sectionDefinition('docs')).toMatchObject({ id: 'docs', label: '产品文档' })
    expect(pageDefinition('changes')).toMatchObject({ id: 'changes', label: '代码变更与评审' })
    // Agent 中心的默认页是运行总览；旧「工作·看板」已并入 Agent Center。
    expect(sectionDefinition('agent-center')).toMatchObject({ id: 'agent-center', label: '运行总览' })
    expect(firstSection('agents')).toBe('agent-center')
  })

  it('marks global sections and environment-bound test sections', () => {
    for (const section of ['home', 'cockpit', 'work-center', 'git-env', 'agent-center', 'policy', 'projects', 'capabilities', 'records', 'config'] as const) expect(isWorkspaceWide(section)).toBe(true)
    // Agent 团队是工作区级团队画布；项目选择器只在规则视图内出现。
    expect(needsProject('policy')).toBe(false)
    expect(needsProject('capabilities')).toBe(false)
    expect(needsProject('cockpit')).toBe(false)
    expect(needsProject('project-work')).toBe(false)
    for (const section of ['cases', 'analysis', 'automation', 'execution', 'defects'] as const) expect(needsEnvironment(section)).toBe(true)
    expect(needsEnvironment('environments')).toBe(false)
    expect(needsProject('cases')).toBe(true)
    expect(needsProject('work-center')).toBe(false)
    // Git 管理是工作区级页面：新机器未配置项目数据时也要能打开。
    expect(needsProject('git-env')).toBe(false)
    expect(sectionDefinition('git-env')).toMatchObject({ id: 'git-env', label: 'Git 管理', group: 'git' })
  })

  it('maps deprecated sections and domains to the three current domains', () => {
    expect(resolveSectionId('work')).toBe('home')
    expect(resolveSectionId('project-work')).toBe('home')
    expect(resolveSectionId('run-center')).toBe('records')
    expect(resolveSectionId('migration')).toBe('config')
    expect(resolveSectionId('preferences')).toBe('config')
    expect(resolveSectionId('unknown')).toBe('home')
    expect(domainDefinition('home').id).toBe('workspace')
    expect(domainDefinition('works').id).toBe('workspace')
    expect(domainDefinition('cockpit').id).toBe('workspace')
    expect(domainDefinition('runs').id).toBe('agents')
    // 旧「工作」「项目空间」两个域都收到同一个「工作空间」入口。
    expect(domainDefinition('work').id).toBe('workspace')
    expect(domainDefinition('projects').id).toBe('workspace')
    expect(domainDefinition('requirements').id).toBe('workspace')
    expect(domainDefinition('config').id).toBe('settings')
    expect(domainOf('cockpit').id).toBe('workspace')
    expect(domainOf('records').id).toBe('agents')
    expect(firstSection('cockpit')).toBe('projects')
  })

  it('keeps legacy keys resolvable to new domains', () => {
    expect(legacyTarget('dev-workbench')).toMatchObject({ domain: 'workspace', section: 'home' })
    expect(legacyTarget('dev-workbench-cockpit')).toMatchObject({ domain: 'workspace', section: 'cockpit' })
    expect(legacyTarget('dev-workbench-home')).toMatchObject({ domain: 'workspace', section: 'home' })
    expect(legacyTarget('dev-workbench-works')).toMatchObject({ domain: 'workspace', section: 'work-center' })
    expect(legacyTarget('dev-workbench-work-center')).toMatchObject({ domain: 'workspace', section: 'work-center' })
    expect(legacyTarget('dev-workbench-work')).toMatchObject({ domain: 'workspace', section: 'home' })
    expect(legacyTarget('dev-workbench-project-space')).toMatchObject({ domain: 'workspace', section: 'projects' })
    expect(legacyTarget('dev-workbench-project')).toMatchObject({ domain: 'workspace', section: 'files' })
    expect(legacyTarget('dev-workbench-run-center')).toMatchObject({ domain: 'agents', section: 'records' })
    expect(legacyTarget('dev-workbench-agents')).toMatchObject({ domain: 'agents', section: 'records' })
    expect(legacyTarget('dev-workbench-config')).toMatchObject({ domain: 'settings', section: 'config' })
    expect(legacyTarget('dev-workbench-environments')).toMatchObject({ domain: 'workspace', section: 'environments' })
    for (const [key, section] of [
      ['dev-workbench-requirements', 'requirements'],
      ['dev-workbench-plan', 'proposals'],
      ['dev-workbench-testing', 'cases'],
      ['dev-workbench-delivery', 'changes'],
    ] as const) {
      const target = { key, domain: 'workspace', section }
      expect(legacyTarget(key), key).toEqual(target)
      expect(registeredLegacyPanels, key).toContainEqual(target)
      expect(sidebarDomains.some(domain => domain.key === (key as string)), key).toBe(false)
    }
    expect(new Set(legacyPanels.map(panel => panel.key)).size).toBe(legacyPanels.length)
    for (const panel of legacyPanels) expect(domainDefinition(panel.domain).sections.some(section => section.id === panel.section)).toBe(true)
  })

  it('registers every main panel key exactly once', () => {
    // `main` 槽位按 key 唯一注册；域 key 与旧 key 撞车会使整套侧栏注册失败（DSH rc5 抛错而非遮蔽）。
    const domainKeys = new Set(domains.map(domain => domain.key))
    expect(registeredLegacyPanels.every(panel => !domainKeys.has(panel.key))).toBe(true)
    const keys = [...domains.map(domain => domain.key), ...registeredLegacyPanels.map(panel => panel.key)]
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('maps current and compatibility targets to current panel keys', () => {
    expect(panelKey('home')).toBe('dev-workbench-workspace')
    expect(panelKey('work-center')).toBe('dev-workbench-workspace')
    expect(panelKey('agent-center')).toBe('dev-workbench-agent-center')
    // 旧「工作·看板」页签已下线：旧 section 值与旧深链继续解析到 Agent Center 总览。
    expect(panelKey('fleet-board')).toBe('dev-workbench-agent-center')
    expect(resolveSectionId('fleet-board')).toBe('agent-center')
    expect(panelKey('cockpit')).toBe('dev-workbench-workspace')
    expect(panelKey('files')).toBe('dev-workbench-workspace')
    expect(panelKey('config')).toBe('dev-workbench-settings')
    expect(panelKey('records')).toBe('dev-workbench-agent-center')
    expect(sectionDefinition('cockpit')).toMatchObject({ id: 'cockpit', label: '待我决定' })
    expect(sectionDefinition('unknown')).toMatchObject({ id: 'home' })
  })

  it('points each workspace group at its first visible page', () => {
    expect(firstGroupSection('mine')).toBe('cockpit')
    expect(firstGroupSection('overview')).toBe('projects')
    expect(firstGroupSection('version')).toBe('releases')
    expect(firstGroupSection('requirements')).toBe('requirements')
    expect(firstGroupSection('documents')).toBe('docs')
    expect(firstGroupSection('development')).toBe('proposals')
    expect(firstGroupSection('testing')).toBe('cases')
    expect(firstGroupSection('git')).toBe('git-env')
    expect(sectionDefinition('projects')).toMatchObject({ label: '项目总览', group: 'overview' })
    expect(sectionDefinition('records').label).toBe('执行记录')
    expect(sectionDefinition('policy').label).toBe('Agent 团队')
  })
})

describe('workbench keyboard navigation', () => {
  const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as const
  it('wraps horizontally and supports Home / End', () => {
    expect(navigationTabTarget(tabs, 'a', 'ArrowLeft')?.id).toBe('c')
    expect(navigationTabTarget(tabs, 'c', 'ArrowRight')?.id).toBe('a')
    expect(navigationTabTarget(tabs, 'b', 'Home')?.id).toBe('a')
    expect(navigationTabTarget(tabs, 'b', 'End')?.id).toBe('c')
  })
  it('does not intercept unrelated keys or empty navigation', () => {
    expect(navigationTabTarget(tabs, 'a', 'Tab')).toBeUndefined()
    expect(navigationTabTarget([], 'a', 'ArrowRight')).toBeUndefined()
  })
  it('recovers from a hidden or stale focused page without skipping the first tab', () => {
    expect(navigationTabTarget(tabs, 'missing', 'ArrowRight')?.id).toBe('a')
    expect(navigationTabTarget(tabs, 'missing', 'ArrowLeft')?.id).toBe('c')
  })
})
