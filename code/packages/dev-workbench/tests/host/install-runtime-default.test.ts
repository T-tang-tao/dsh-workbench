import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

// Real DSH installation applies the package patch before Host schema defaults.
// A PATH-level python here silently disables the managed runtime on fresh installs.
describe('installed Workbench runtime configuration', () => {
  it('does not override managed Python on fresh installation', async () => {
    const patch = await readFile(new URL('../../cordis.patch.yml', import.meta.url), 'utf8')
    const host = patch.slice(patch.indexOf('- id: dev-workbench'), patch.indexOf('- id: preset-project-init'))
    expect(host).toContain('name: dsh-dev-workbench')
    expect(host).toMatch(/pythonExecutable:\s*['"]{2}\s*$/m)
    expect(host).not.toMatch(/pythonExecutable:\s*python(?:\s|$)/)
  })
})
