import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { validateSkillCatalog } from '../../../../tools/check-skill-catalog.mjs'

const packageRoot = fileURLToPath(new URL('../..', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function copyPackage() {
  const path = mkdtempSync(join(tmpdir(), 'dsh-skill-catalog-'))
  dirs.push(path)
  for (const name of ['skills', 'skills-ui', 'prompt-packs', 'cordis.patch.yml']) {
    cpSync(join(packageRoot, name), join(path, name), { recursive: true })
  }
  return path
}

describe('packaged Skill catalog', () => {
  it('matches the registered Markdown and actual Cordis preset scopes', () => {
    expect(validateSkillCatalog(packageRoot)).toEqual([])
  })

  it('rejects body drift and missing registration', () => {
    const path = copyPackage()
    const file = join(path, 'skills/requirement-writing/SKILL.md')
    writeFileSync(file, readFileSync(file, 'utf8') + '\nchanged')
    const manifestPath = join(path, 'prompt-packs/skill-catalog.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.skills = manifest.skills.filter((item: { id: string }) => item.id !== 'skill.ui-prototype')
    writeFileSync(manifestPath, JSON.stringify(manifest))
    expect(validateSkillCatalog(path)).toEqual(expect.arrayContaining([
      'Skill checksum differs; update version and hash: skill.requirement-writing',
      'Unregistered Skill: skills-ui/ui-prototype/SKILL.md',
    ]))
  })

  it('rejects preset drift and unavailable sources', () => {
    const path = copyPackage()
    const patchPath = join(path, 'cordis.patch.yml')
    writeFileSync(patchPath, readFileSync(patchPath, 'utf8').replace("'skills-ui'", "'skills-off'"))
    rmSync(join(path, 'skills/traceability/SKILL.md'))
    expect(validateSkillCatalog(path)).toEqual(expect.arrayContaining([
      'Skill preset scope differs from Cordis wiring: skill.ui-prototype',
      'Unknown or missing Skill source: skills/traceability/SKILL.md',
    ]))
  })
})
