import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { scenarioRegistry, scenarioNavigation } from '../../src/scenarios/builtins.js'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { ENTRY_CARDS } from '../../src/client/entryCards.js'
import { CLIENT_PROMPT_CATALOG } from '../../src/client/clientPromptCatalog.js'
import { proposalTask } from '../../src/client/proposalTasks.js'
import { devTask } from '../../src/client/devTasks.js'
import { developmentHandoffs } from '../../src/scenarios/definitions/development.js'
import { resolveWorkflowRoute } from '../../src/superagent/host/workflow-route.ts'
import { domains, needsEnvironment, resolveSectionId, sectionIcons } from '../../src/client/navigation.js'

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const presetIds = new Set([...read('cordis.patch.yml').matchAll(/^    - id: preset-(.+)$/gm)].map(match => match[1].trim()))
const promptIds = new Set([...read('prompt-packs/manifest.yaml').matchAll(/^\s+- id: (\S+)/gm)].map(match => match[1]))
const skillIds = new Set<string>((JSON.parse(read('prompt-packs/skill-catalog.json')) as { skills: { id: string }[] }).skills.map(item => item.id))
const toolIds = new Set([...read('src/host/tools.ts').matchAll(/name:'(dsh_dev_[a-z_]+)'/g)].map(match => match[1]))
const agents = new Map(AGENT_SEEDS.map(agent => [agent.agentId, agent]))
const cards = new Map(ENTRY_CARDS.map(card => [card.id, card]))

describe('built-in scenario contract', () => {
  it('binds navigation to real legacy sections, icons and environment prerequisites', () => {
    const workspace = domains.find(item => item.id === 'workspace')!
    const visible = workspace.sections.filter(item => scenarioRegistry.ownerOf(item.id))
    expect(visible).toHaveLength(scenarioNavigation.length)
    for (const page of scenarioNavigation) {
      expect(resolveSectionId(page.id)).toBe(page.id)
      expect(workspace.sections.find(item => item.id === page.id)).toMatchObject({ label: page.label, group: page.group })
      expect(sectionIcons[resolveSectionId(page.id)]).toBeDefined()
      expect(needsEnvironment(page.id)).toBe(page.needsEnvironment === true)
    }
  })
  it('keeps the actual development handoff payloads and scenario declaration in sync', () => {
    const definition = scenarioRegistry.get('development')!
    expect(definition.clientHandoffs).toEqual([developmentHandoffs.proposal, developmentHandoffs.tasks])
    for (const handoff of definition.clientHandoffs!) {
      expect(Object.hasOwn(CLIENT_PROMPT_CATALOG, handoff.prompt)).toBe(true)
      expect(definition.capabilities!.presets).toContain(handoff.preset)
    }
    const proposal = proposalTask({ title: '审阅方案', description: '确认范围', linkedRequirementIds: ['REQ-01'] })
    const tasks = devTask({ proposals: ['PROP-01'], plans: [], analyses: [] })
    expect(proposal).toMatchObject({ preset: developmentHandoffs.proposal.preset, proposal: true })
    expect(tasks).toMatchObject({ preset: developmentHandoffs.tasks.preset, devTasks: true })
    expect(proposal.objective).toContain('REQ-01')
    expect(tasks.objective).toContain('PROP-01')
  })
  it('references real capabilities without copying or granting permission', () => {
    for (const scenario of scenarioRegistry.list()) {
      const refs = scenario.capabilities!
      expect(refs).toBeDefined()
      for (const id of scenario.agents ?? []) {
        expect(agents.has(id), id).toBe(true)
        expect(refs.presets).toContain(agents.get(id)!.preset)
      }
      for (const id of refs.presets) expect(presetIds.has(id), id).toBe(true)
      for (const id of refs.skills) expect(skillIds.has(id), id).toBe(true)
      for (const id of refs.prompts) expect(promptIds.has(id), id).toBe(true)
      for (const id of refs.tools) expect(toolIds.has(id), id).toBe(true)
      for (const id of refs.workflowKinds) {
        const route = resolveWorkflowRoute(id)
        expect(route.stages.length).toBeGreaterThan(0)
        if (id !== 'requirement') expect(route.level, id).not.toBe('full-project')
      }
      for (const id of refs.entryCards) {
        expect(cards.has(id), id).toBe(true)
        expect(refs.presets).toContain(cards.get(id)!.preset)
        expect(refs.workflowKinds).toContain(cards.get(id)!.kind)
      }
    }
  })
})
