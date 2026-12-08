import { describe, expect, it } from 'vitest'
import { ScenarioRegistry, defineScenario } from '../../src/scenarios/registry.js'
import { composeScenarioPages } from '../../src/scenarios/client/composition.js'
import { domainDefinition, scenarioNavigationView, primarySectionTarget, validateScenarioNavigation, resolveSectionId, resolveGroupId } from '../../src/client/navigation.js'

const page = { id: 'future-page', label: '未来页面', description: '独立场景', group: 'development', order: 115, icon: 'LayoutGrid' }
const future = defineScenario({ id: 'future', version: 1, label: '未来场景', description: '扩展试点', entry: 'future-page', navigation: [page] })
describe('scenario composition and navigation recovery', () => {
  it('registers a new scenario page in a fresh composition without a central business mapping', () => {
    const registry = new ScenarioRegistry([future])
    const contribution = { id: page.id, render: () => 'future', refreshable: false, assetPolling: true }
    expect(composeScenarioPages(registry, [{ id: future.id, pages: [contribution] }]).get(page.id)?.render()).toBe('future')
    expect(Object.isFrozen(composeScenarioPages(registry, [{ id: future.id, pages: [contribution] }]).get(page.id))).toBe(true)
    expect(() => composeScenarioPages(registry, [])).toThrow(/Missing/)
    expect(() => composeScenarioPages(registry, [{ id: future.id, pages: [] }])).toThrow(/Incomplete/)
    expect(() => composeScenarioPages(registry, [{ id: future.id, pages: [{ ...contribution, id: 'other' }] }])).toThrow(/Invalid/)
    expect(() => composeScenarioPages(registry, [{ id: future.id, pages: [contribution] }, { id: future.id, pages: [contribution] }])).toThrow(/duplicate/)
  })
  it('rejects collisions with shared pages and unsupported groups or icons', () => {
    expect(() => validateScenarioNavigation([page], [], ['development'], ['LayoutGrid'])).not.toThrow()
    expect(() => validateScenarioNavigation([page], [page.id], ['development'], ['LayoutGrid'])).toThrow(/Duplicate/)
    expect(() => validateScenarioNavigation([page, page], [], ['development'], ['LayoutGrid'])).toThrow(/Duplicate/)
    expect(() => validateScenarioNavigation([page], [], ['testing'], ['LayoutGrid'])).toThrow(/group/)
    expect(() => validateScenarioNavigation([page], [], ['development'], ['Bot'])).toThrow(/icon/)
    for (const id of ['work', 'migration', 'preferences']) expect(() => validateScenarioNavigation([{ ...page, id }], ['work', 'migration', 'preferences'], ['development'], ['LayoutGrid'])).toThrow(/Duplicate/)
    for (const icon of ['toString', '__proto__']) expect(() => validateScenarioNavigation([{ ...page, icon }], [], ['development'], ['LayoutGrid'])).toThrow(/icon/)
    expect(resolveSectionId('toString')).toBe('home')
    expect(resolveSectionId('migration')).toBe('config')
    expect(resolveGroupId('__proto__')).toBeUndefined()
    expect(domainDefinition('constructor').id).toBe('workspace')
  })
  it('keeps shared pages available when all scenarios are hidden and recovers blocked deep links', () => {
    const view = scenarioNavigationView(domainDefinition('workspace'), 'requirements', '', [])
    expect(view.blockedScenario?.id).toBe('requirements')
    expect(view.visibleSections.map(item => item.id)).toContain('work-center')
    expect(view.visibleSections.map(item => item.id)).not.toContain('requirements')
    expect(view.activeGroup).toBe('overview')
    expect(primarySectionTarget(view, 'requirements', 'overview')).toBe('projects')
    expect(primarySectionTarget(view, 'requirements', 'mine')).toBe('cockpit')
    expect(primarySectionTarget(view, 'requirements', 'requirements')).toBeUndefined()
  })
  it('focuses one scenario and exits focus for deep links outside that scenario', () => {
    const domain = domainDefinition('workspace')
    const focused = scenarioNavigationView(domain, 'cases', 'testing', ['testing', 'requirements'])
    expect(focused.scenario?.id).toBe('testing')
    expect(focused.grouped).toBe(false)
    expect(focused.visibleSections.every(item => focused.scenario!.pages.includes(item.id))).toBe(true)
    expect(primarySectionTarget(focused, 'cases', 'execution')).toBe('execution')
    expect(primarySectionTarget(focused, 'cases', 'requirements')).toBeUndefined()
    const external = scenarioNavigationView(domain, 'requirements', 'testing', ['testing', 'requirements'])
    expect(external.scenario).toBeUndefined()
    expect(external.blockedScenario).toBeUndefined()
    expect(primarySectionTarget(external, 'requirements', 'requirements')).toBeUndefined()
  })
})
