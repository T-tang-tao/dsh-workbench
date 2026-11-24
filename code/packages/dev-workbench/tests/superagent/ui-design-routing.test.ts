import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { stagesFor } from '../../src/superagent/host/service.ts'

const packageRoot = new URL('../../', import.meta.url)
const patch = readFileSync(new URL('cordis.patch.yml', packageRoot), 'utf8')
const labels = readFileSync(new URL('src/superagent/client/labels.ts', packageRoot), 'utf8')

describe('UI design worker routing', () => {
  it('maps ui-design tickets to a single design stage', () => {
    expect(stagesFor('ui-design')).toEqual(['design'])
    expect(stagesFor('bug')).not.toEqual(['design'])
  })

  it('registers one assignable UI/UX worker with a dedicated preset', () => {
    const agent = AGENT_SEEDS.find(item => item.agentId === 'agent-uiux')
    expect(agent).toBeDefined()
    expect(agent?.preset).toBe('uiux-design-engineer')
    expect(agent?.assignable).toBe(true)
    expect(agent?.domain).toBe('product-ui-ux')
    expect(patch).toContain('id: uiux-design-engineer')
    expect(patch).toContain('skills-ui')
    expect(labels).toContain("kind === 'ui-design'")
  })

  it('ships four UI skills inside the size budget', () => {
    const skills = readdirSync(new URL('skills-ui/', packageRoot), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
    expect(skills).toEqual(['ui-design-brief', 'ui-impact-triage', 'ui-product-ux', 'ui-prototype'])
    for (const skill of skills) {
      const body = readFileSync(new URL(`skills-ui/${skill}/SKILL.md`, packageRoot), 'utf8')
      expect(body).toContain(`name: ${skill}`)
      expect(body.length).toBeLessThanOrEqual(8000)
    }
  })
})
