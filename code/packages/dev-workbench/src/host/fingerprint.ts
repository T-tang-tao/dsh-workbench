import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import type { RuntimeConfig } from './command.ts'

const ignoredDirectories = new Set(['.git', '.hg', '.svn', '.dev-workbench', '.venv', 'venv', 'node_modules', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', 'build', 'dist'])
const inputExtension = /\.(?:py|pyi|ya?ml|json|toml|txt|cfg|ini|lock|feature|sql|csv|xml|env)$/i
const within = (path: string, root: string) => { const value = relative(root, path); return value === '' || (!value.startsWith(`..${sep}`) && value !== '..' && !isAbsolute(value)) }
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

async function document(path: string): Promise<{ text: string; data: Record<string, unknown> }> {
  const text = await readFile(path, 'utf8')
  try { return { text, data: object(parse(text, { version: '1.1', prettyErrors: false })) } }
  catch { throw new Error('YAML document is invalid') }
}

/** Filesystem input identity only: output archives never participate in collection identity. */
export async function projectFingerprint(config: RuntimeConfig, projectId: string): Promise<string> {
  const workspace = resolve(config.workspaceRoot)
  const registry = await document(join(workspace, 'DEV_WORKSPACE.yaml'))
  const registered = object(registry.data.projects)[projectId]
  const entry = typeof registered === 'string' ? { path: registered } : object(registered)
  // 历史清单把自托管项目的登记写成裸 `.`：YAML 1.1（本文件就用 1.1 读）把它解析成数字 NaN，
  // YAML 1.2 解析成 null，两种都不是字符串。这里按工作区根兼容读取，写入侧早已归一化成 `./`。
  // 键缺失或空串仍判「未登记」。
  const legacyBareDot = entry.path === null || (typeof entry.path === 'number' && Number.isNaN(entry.path))
  const mapping = typeof entry.path === 'string' ? entry.path : legacyBareDot ? '.' : ''
  if (!mapping.trim() || object(registered).enabled === false) throw new Error(`Workspace does not register project ${projectId}`)
  const registeredPath = resolve(workspace, mapping)
  const project = await realpath(registeredPath.endsWith('TEST_PROJECT.yaml') ? dirname(registeredPath) : registeredPath)
  const manifest = await document(join(project, 'TEST_PROJECT.yaml'))
  const outputValue = object(manifest.data.output).directory
  const output = resolve(project, typeof outputValue === 'string' ? outputValue : 'reports')
  // A project may use its own root as output root; never exclude its input tree.
  const excludedOutput = output !== project && within(output, project) ? output : undefined
  const records = [JSON.stringify(config), registry.text, manifest.text]
  const visited = new Set<string>()
  async function walk(directory: string, root: string, prefix: string): Promise<void> {
    let entries
    try {
      const identity = `${prefix}:${await realpath(directory)}`
      if (visited.has(identity)) return
      visited.add(identity)
      entries = await readdir(directory, { withFileTypes: true })
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { records.push(`${prefix}:${relative(root, directory)}:missing`); return }; throw error }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name)
      if (excludedOutput && root === project && within(path, excludedOutput)) continue
      if ((entry.isDirectory() || entry.isSymbolicLink()) && ignoredDirectories.has(entry.name)) continue
      if (entry.isDirectory()) { await walk(path, root, prefix); continue }
      if (entry.isSymbolicLink()) {
        const target = await realpath(path)
        if (!within(target, root)) { records.push(`${prefix}:${relative(root, path)}:external-link:${target}`); continue }
        const linked = await stat(path)
        if (linked.isDirectory()) { records.push(`${prefix}:${relative(root, path)}:directory-link:${target}`); await walk(path, root, prefix); continue }
      }
      // Projects may depend on extensionless flags or custom fixture formats.
      if (prefix === 'runtime' && !inputExtension.test(entry.name) && !entry.name.startsWith('.env')) continue
      const metadata = await stat(path, { bigint: true })
      records.push(`${prefix}:${relative(root, path)}:${metadata.size}:${metadata.mtimeNs}:${metadata.ctimeNs}`)
    }
  }
  await walk(project, project, 'project')
  await walk(resolve(config.runtimeRoot), resolve(config.runtimeRoot), 'runtime')
  if (isAbsolute(config.pythonExecutable)) {
    const interpreter = await stat(config.pythonExecutable, { bigint: true })
    records.push(`python:${interpreter.size}:${interpreter.mtimeNs}:${interpreter.ctimeNs}`)
  }
  return createHash('sha256').update(records.join('\n')).digest('hex')
}
