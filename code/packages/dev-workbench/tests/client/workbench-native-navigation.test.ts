import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('native Workbench navigation', () => {
  it('registers only the immersive launcher and preserves the legacy main panel routes', () => {
    const client = readFileSync(new URL('../../src/client/index.ts', import.meta.url), 'utf8')
    const superagent = readFileSync(new URL('../../src/superagent/client/index.ts', import.meta.url), 'utf8')
    const sidebar = (source: string) => source.match(/name:\s*'sidebar\.panellist'/g) ?? []
    expect(sidebar(client)).toHaveLength(1)
    expect(sidebar(superagent)).toHaveLength(0)
    expect(client).toContain("id: workbenchModePanel")
    expect(client).toContain("key: domain.key")
    expect(client).toContain("key: legacy.key")
    expect(superagent).toContain("name: 'main', key: 'superagent'")
  })

  it('reads optional immersive progress routing through the Cordis registry, not an uninjected property', () => {
    const superagent = readFileSync(new URL('../../src/superagent/client/index.ts', import.meta.url), 'utf8')
    expect(superagent).not.toMatch(/\[['"]workbench\.mode\.openProgress['"]\]/)
    expect(superagent).toMatch(/\.get\('workbench\.mode\.openProgress'\s*,\s*false\)/)
  })
})
