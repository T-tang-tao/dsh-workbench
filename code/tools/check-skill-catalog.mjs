import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOTS = ['skills', 'skills-ui']
const IDENTIFIER = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DEFAULT_PATH = 'prompt-packs/skill-catalog.json'
const normalizedText = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const canonical = values => JSON.stringify([...values].sort())

function collectPresetScopes(patch) {
  const scopes = Object.fromEntries(ROOTS.map(root => [root, new Set()]))
  for (const [, preset, body] of patch.matchAll(/^    - id: preset-([a-z0-9-]+)\n([\s\S]*?)(?=^    - id: |$(?![\s\S]))/gm)) {
    for (const [, root] of body.matchAll(/package\\\.json\$\/, '(skills(?:-ui)?)'\)/g)) scopes[root].add(preset)
  }
  return scopes
}

/** Verify the inventory of the actual installed Markdown, without copying or executing any Skill body. */
export function validateSkillCatalog(packageRoot) {
  const errors = []
  try {
    const manifest = JSON.parse(normalizedText(join(packageRoot, DEFAULT_PATH)))
    if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.skills)) return ['Invalid Skill catalog: expected schemaVersion 1 and a skills array']
    const scopes = collectPresetScopes(normalizedText(join(packageRoot, 'cordis.patch.yml')))
    const available = new Map()
    for (const root of ROOTS) {
      const directory = join(packageRoot, root)
      if (!lstatSync(directory).isDirectory()) { errors.push('Invalid Skill root: ' + root); continue }
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !IDENTIFIER.test(entry.name)) continue
        const source = root + '/' + entry.name + '/SKILL.md'
        const path = join(packageRoot, source)
        if (!existsSync(path)) continue
        if (!lstatSync(path).isFile()) { errors.push('Skill source is not a regular file: ' + source); continue }
        available.set(source, { root, name: entry.name, text: normalizedText(path) })
      }
    }
    const ids = new Set()
    const sources = new Set()
    for (const row of manifest.skills) {
      if (!row || typeof row.source !== 'string' || !available.has(row.source)) {
        errors.push('Unknown or missing Skill source: ' + String(row?.source))
        continue
      }
      const { root, name, text } = available.get(row.source)
      if (row.id !== 'skill.' + name) errors.push('Invalid Skill ID for ' + row.source)
      if (ids.has(row.id) || sources.has(row.source)) errors.push('Duplicate Skill ID or source: ' + row.id)
      ids.add(row.id)
      sources.add(row.source)
      if (!Number.isSafeInteger(row.version) || row.version < 1) errors.push('Invalid Skill version: ' + row.id)
      const frontmatter = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1]
      const loadedName = frontmatter?.match(/^name: ([a-z0-9-]+)[ \t]*$/m)?.[1]
      if (loadedName !== name) errors.push('Skill discovery name differs from catalog: ' + row.id)
      const digest = createHash('sha256').update(text).digest('hex')
      if (row.sha256 !== digest) errors.push('Skill checksum differs; update version and hash: ' + row.id)
      const expected = scopes[root]
      if (!expected.size || !Array.isArray(row.presets) || row.presets.some(preset => typeof preset !== 'string')
        || canonical(row.presets) !== canonical(expected)) errors.push('Skill preset scope differs from Cordis wiring: ' + row.id)
    }
    for (const source of available.keys()) if (!sources.has(source)) errors.push('Unregistered Skill: ' + source)
    return errors
  } catch (error) {
    return [...errors, 'Unreadable Skill catalog or package: ' + error.message]
  }
}
