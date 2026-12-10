import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import type { UiDesignManifestView } from '../shared/ui-design.js'
import { toManifestView, uiDesignManifestSchema } from './model.js'

export class UiDesignError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'UiDesignError'
  }
}

const DESIGN_ID = /^UI-[A-Za-z0-9][A-Za-z0-9-]{2,63}$/
const VERSION_DIR = /^v(\d+)$/
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.cache', '.dsh-cache'])
const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TREE_FILES = 5000
const MAX_TREE_BYTES = 100 * 1024 * 1024

export interface ReadManifestResult {
  manifest: ReturnType<typeof uiDesignManifestSchema.parse>
  manifestChecksum: string
  manifestPath: string
  versionDir: string
}

export interface DraftEntry {
  designId: string
  version: number
  path: string
  manifest?: UiDesignManifestView
  warnings: string[]
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function assertDesignId(designId: string): void {
  if (!DESIGN_ID.test(designId)) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Invalid design ID: ' + designId)
}

/** Immutable prototype snapshot store under <projectRoot>/.dsh-workbench/ui-prototypes. */
export class PrototypeStore {
  constructor(private readonly projectRoot: (projectId: string) => Promise<string>) {}

  async root(projectId: string): Promise<string> {
    const project = await this.projectRoot(projectId)
    return join(project, '.dsh-workbench', 'ui-prototypes')
  }

  async designDir(projectId: string, designId: string): Promise<string> {
    assertDesignId(designId)
    return join(await this.root(projectId), designId)
  }

  async versionDir(projectId: string, designId: string, version: number): Promise<string> {
    if (!Number.isInteger(version) || version < 1) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Invalid design version')
    return join(await this.designDir(projectId, designId), 'v' + version)
  }

  /** Resolve a project-relative path and refuse parent traversal, symlink escape and absolute paths. */
  async resolveInside(root: string, relativePath: string): Promise<string> {
    if (!relativePath || relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[a-z]:/i.test(relativePath)) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Path must be relative: ' + relativePath)
    }
    const normalized = relativePath.replaceAll('\\', '/')
    if (normalized.split('/').includes('..') || normalized.includes('\u0000')) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Path traversal is not allowed: ' + relativePath)
    }
    const rootResolved = resolve(root)
    const target = resolve(rootResolved, normalized)
    if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Path escapes the prototype store: ' + relativePath)
    }
    try {
      const real = await realpath(target)
      if (real !== rootResolved && !real.startsWith(rootResolved + sep)) {
        throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Path resolves outside the prototype store: ' + relativePath)
      }
      return real
    } catch (error) {
      if (error instanceof UiDesignError) throw error
      const code = (error as { code?: string }).code
      if (code !== 'ENOENT') throw error
      // Target may not exist yet; verify the nearest existing parent is still inside the store.
      let parent = target
      for (let depth = 0; depth < 32; depth += 1) {
        parent = resolve(parent, '..')
        if (!parent.startsWith(rootResolved + sep) && parent !== rootResolved) {
          throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Path escapes the prototype store: ' + relativePath)
        }
        try {
          const realParent = await realpath(parent)
          if (realParent !== rootResolved && !realParent.startsWith(rootResolved + sep)) {
            throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Parent resolves outside the prototype store: ' + relativePath)
          }
          break
        } catch (parentError) {
          if (parentError instanceof UiDesignError) throw parentError
          if ((parentError as { code?: string }).code !== 'ENOENT') throw parentError
        }
      }
      return target
    }
  }

  async readManifest(projectId: string, designId: string, version: number): Promise<ReadManifestResult> {
    const versionDir = await this.versionDir(projectId, designId, version)
    const manifestPath = await this.resolveInside(versionDir, 'manifest.yaml')
    let raw: string
    try {
      raw = await readFile(manifestPath, 'utf8')
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Manifest not found for ' + designId + ' v' + version)
      throw error
    }
    let parsed: unknown
    try {
      parsed = parseYaml(raw)
    } catch (error) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Manifest is not valid YAML: ' + (error instanceof Error ? error.message : String(error)))
    }
    const result = uiDesignManifestSchema.safeParse(parsed)
    if (!result.success) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', result.error.issues.slice(0, 5).map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '))
    }
    if (result.data.designId !== designId || result.data.version !== version) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Manifest designId/version does not match the registration request')
    }
    return { manifest: result.data, manifestChecksum: sha256(raw), manifestPath, versionDir }
  }

  /** Deterministic SHA-256 over files (relative path + bytes) in one immutable version directory. */
  async checksumVersion(projectId: string, designId: string, version: number, excludeGeneratedHandoff = false): Promise<string> {
    const versionDir = await this.versionDir(projectId, designId, version)
    const files: string[] = []
    let total = 0
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Symlink is not allowed in prototype store: ' + entry.name)
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue
          await walk(full)
        } else if (entry.isFile()) {
          const rel = relative(versionDir, full).replaceAll('\\', '/')
          if (!excludeGeneratedHandoff || rel !== 'handoff.md') files.push(rel)
        }
      }
    }
    await walk(versionDir)
    files.sort()
    const hash = createHash('sha256')
    for (const file of files) {
      const full = await this.resolveInside(versionDir, file)
      const info = await stat(full)
      total += info.size
      if (files.length > MAX_TREE_FILES) throw new UiDesignError('UI_DESIGN_STORE_TOO_LARGE', 'Too many files in one design version')
      if (total > MAX_TREE_BYTES) throw new UiDesignError('UI_DESIGN_STORE_TOO_LARGE', 'Design version exceeds the size limit')
      hash.update(file)
      hash.update('\u0000')
      hash.update(await readFile(full))
      hash.update('\u0000')
    }
    return hash.digest('hex')
  }

  async listVersionFiles(projectId: string, designId: string, version: number): Promise<string[]> {
    const versionDir = await this.versionDir(projectId, designId, version)
    const output: string[] = []
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue
          await walk(full)
        } else if (entry.isFile()) {
          output.push(relative(versionDir, full).replaceAll('\\', '/'))
          if (output.length >= 200) return
        }
      }
    }
    await walk(versionDir).catch(error => {
      if ((error as { code?: string }).code === 'ENOENT') throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Design version not found')
      throw error
    })
    output.sort()
    return output
  }

  async readVersionFile(input: {
    projectId: string
    designId: string
    version: number
    path: string
    encoding: 'utf8' | 'base64'
  }): Promise<{ content: string; bytes: number }> {
    const versionDir = await this.versionDir(input.projectId, input.designId, input.version)
    const file = await this.resolveInside(versionDir, input.path)
    const info = await stat(file)
    if (!info.isFile()) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'File not found: ' + input.path)
    if (info.size > MAX_FILE_BYTES) throw new UiDesignError('UI_DESIGN_FILE_TOO_LARGE', 'File exceeds 4 MiB: ' + input.path)
    const buffer = await readFile(file)
    return {
      content: input.encoding === 'base64' ? buffer.toString('base64') : buffer.toString('utf8'),
      bytes: buffer.byteLength,
    }
  }

  async forkStudioDraft(input: { projectId: string; designId: string; version: number; fromVersion: number;
    expectedAcceptedChecksum: string; path: string; html: string; workId: string; actor: string; now: string }): Promise<void> {
    const { projectId, designId, version, fromVersion, path, html } = input
    if (version !== fromVersion + 1 || !/\.html?$/i.test(path) || Buffer.byteLength(html, 'utf8') > MAX_FILE_BYTES) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Invalid prototype draft version, page or size')
    }
    const design = await this.designDir(projectId, designId)
    const project = await realpath(await this.projectRoot(projectId))
    const realDesign = await realpath(design)
    if (realDesign !== join(project, '.dsh-workbench', 'ui-prototypes', designId)) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Design directory is not inside the canonical project store')
    }
    const verifySource = async () => {
      const original = await this.checksumVersion(projectId, designId, fromVersion)
      if (original === input.expectedAcceptedChecksum) return
      if (await this.checksumVersion(projectId, designId, fromVersion, true) === input.expectedAcceptedChecksum) return
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Confirmed design files have changed')
    }
    await verifySource()
    const loaded = await this.readManifest(projectId, designId, fromVersion)
    if (loaded.manifest.projectId !== projectId || loaded.manifest.workId !== input.workId) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Prototype belongs to a different Work or project')
    }
    const files = await this.listVersionFiles(projectId, designId, fromVersion)
    if (!files.includes(path) || files.length >= 200) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Select an existing HTML page from a prototype with fewer than 200 files')
    const { manifestChecksum: _checksum, prototypeCommit: _commit, ...previous } = loaded.manifest
    const manifest = uiDesignManifestSchema.parse({ ...previous, previousVersion: fromVersion, version,
      createdAt: input.now, createdBy: input.actor, evidence: [] })
    const target = join(realDesign, 'v' + version)
    const present = await stat(target).then(() => true, error => {
      if ((error as { code?: string }).code === 'ENOENT') return false
      throw error
    })
    if (present) throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Next design version already exists; open its draft instead')
    const directory = await mkdtemp(join(realDesign, '.studio-draft-'))
    for (const file of files) {
      if (file === 'manifest.yaml' || file === 'handoff.md') continue
      const target = await this.resolveInside(directory, file)
      await mkdir(dirname(target), { recursive: true })
      const data = file === path ? html : Buffer.from((await this.readVersionFile({
        projectId, designId, version: fromVersion, path: file, encoding: 'base64',
      })).content, 'base64')
      await writeFile(target, data, { flag: 'wx' })
    }
    await writeFile(join(directory, 'manifest.yaml'), stringifyYaml(manifest), { flag: 'wx', encoding: 'utf8' })
    await verifySource()
    // Reserve with an exclusive directory creation. A concurrent draft must not be replaced.
    try { await mkdir(target) } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Next design version already exists; open its draft instead')
    }
    // Move individual entries into our newly reserved directory, then publish the manifest last.
    for (const entry of await readdir(directory)) if (entry !== 'manifest.yaml') {
      await rename(join(directory, entry), join(target, entry))
    }
    await rename(join(directory, 'manifest.yaml'), join(target, 'manifest.yaml'))
    await rmdir(directory).catch(() => undefined)
  }

  async listDrafts(projectId: string): Promise<DraftEntry[]> {
    const root = await this.root(projectId)
    const drafts: DraftEntry[] = []
    let designs: string[]
    try {
      designs = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() && DESIGN_ID.test(entry.name)).map(entry => entry.name)
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return []
      throw error
    }
    designs.sort()
    for (const designId of designs) {
      const designDir = join(root, designId)
      const entries = await readdir(designDir, { withFileTypes: true }).catch(() => [])
      const versions = entries
        .filter(entry => entry.isDirectory() && VERSION_DIR.test(entry.name))
        .map(entry => Number(VERSION_DIR.exec(entry.name)?.[1]))
        .filter((value): value is number => Number.isInteger(value) && value > 0)
        .sort((left, right) => left - right)
      for (const version of versions) {
        try {
          const { manifest, manifestChecksum } = await this.readManifest(projectId, designId, version)
          drafts.push({
            designId,
            version,
            path: '.dsh-workbench/ui-prototypes/' + designId + '/v' + version,
            manifest: toManifestView(manifest, manifestChecksum),
            warnings: [],
          })
        } catch (error) {
          drafts.push({
            designId,
            version,
            path: '.dsh-workbench/ui-prototypes/' + designId + '/v' + version,
            warnings: [error instanceof Error ? error.message : String(error)],
          })
        }
        if (drafts.length >= 50) return drafts
      }
    }
    return drafts
  }

  async writeHandoff(projectId: string, designId: string, version: number, markdown: string): Promise<{ path: string; checksum: string }> {
    const versionDir = await this.versionDir(projectId, designId, version)
    const target = await this.resolveInside(versionDir, 'handoff.md')
    await mkdir(versionDir, { recursive: true })
    await writeFile(target, markdown, 'utf8')
    return { path: relative(versionDir, target).replaceAll('\\', '/'), checksum: sha256(markdown) }
  }
}
