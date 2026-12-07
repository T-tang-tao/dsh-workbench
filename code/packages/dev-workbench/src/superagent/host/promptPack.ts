import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse } from 'yaml'

export type PromptFragmentType = 'core' | 'agent' | 'workflow' | 'task'

/** 固定组合顺序：后层只能追加，不能改写前层；project/team 由运行时追加。 */
export const PROMPT_LAYERS = ['core', 'agent', 'workflow', 'task', 'project', 'team'] as const
export type PromptLayer = (typeof PROMPT_LAYERS)[number]

export type PromptPackErrorCode =
  | 'PROMPT_PACK_MISSING'
  | 'PROMPT_PACK_INVALID'
  | 'PROMPT_PACK_DUPLICATE_ID'
  | 'PROMPT_PACK_UNKNOWN_ID'
  | 'PROMPT_PACK_INCLUDE_CYCLE'
  | 'PROMPT_PACK_MISSING_VARIABLE'
  | 'PROMPT_PACK_UNKNOWN_VARIABLE'
  | 'PROMPT_PACK_BUDGET'

export class PromptPackError extends Error {
  constructor(readonly code: PromptPackErrorCode, message: string) {
    super(message)
    this.name = 'PromptPackError'
  }
}

export interface PromptVariable {
  name: string
  required: boolean
  default?: string
}

export interface PromptFragment {
  id: string
  version: number
  type: PromptFragmentType
  appliesTo: Record<string, unknown>
  includes: string[]
  variables: PromptVariable[]
  budget: number
  source: string
  text: string
  hash: string
  order: number
}

export interface PromptPack {
  pack: string
  version: number
  budget: number
  fragments: PromptFragment[]
  byId: ReadonlyMap<string, PromptFragment>
}

export interface PromptFragmentTrace {
  id: string
  version: number
  hash: string
}

export interface PromptTrace {
  pack: string
  packVersion: number
  pluginVersion: string
  composedHash: string
  fragments: PromptFragmentTrace[]
  teamRules?: { revision: number; hash: string }
}

export interface ComposePromptInput {
  ids: readonly string[]
  variables?: Record<string, string | undefined>
  /** 只读项目/工作区规则快照，作为倒数第二层追加。 */
  project?: string
  /** PromptBook 团队规则，作为最后一层追加。 */
  team?: string
  teamRevision?: number
  maxChars?: number
}

export interface ComposedPrompt {
  text: string
  trace: PromptTrace
}

const IF_OPEN = /\{\{#if\s+([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g
const IF_BLOCK = /\{\{#if\s+([A-Za-z][A-Za-z0-9_]*)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g
const IF_TOKEN = /\{\{#if\s+([A-Za-z][A-Za-z0-9_]*)\s*\}\}|\{\{\/if\}\}/g
const VARIABLE = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g
const VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/
const FRAGMENT_TYPES: readonly PromptFragmentType[] = ['core', 'agent', 'workflow', 'task']

const invalid = (message: string): PromptPackError => new PromptPackError('PROMPT_PACK_INVALID', message)
const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const asString = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined
const asPositiveInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined

export const normalizePromptText = (text: string): string =>
  text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()

export function hashPromptText(text: string): string {
  return createHash('sha256').update(normalizePromptText(text)).digest('hex')
}

export function withComposedHash(trace: PromptTrace, text: string): PromptTrace {
  return { ...trace, composedHash: hashPromptText(text) }
}

function parseVariables(value: unknown, id: string): PromptVariable[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid(`片段 ${id} 的 variables 必须是数组`)
  const names = new Set<string>()
  return value.map((item, index) => {
    const record = typeof item === 'string' ? { name: item } : asRecord(item)
    if (!record) throw invalid(`片段 ${id} 的 variables[${index}] 必须是变量名或对象`)
    const name = asString(record.name)?.trim()
    if (!name || !VARIABLE_NAME.test(name)) throw invalid(`片段 ${id} 的 variables[${index}] 变量名非法`)
    if (names.has(name)) throw invalid(`片段 ${id} 重复声明变量 ${name}`)
    names.add(name)
    const fallback = record.default
    if (fallback !== undefined && typeof fallback !== 'string') {
      throw invalid(`片段 ${id} 的变量 ${name} 默认值必须是字符串`)
    }
    if (record.required !== undefined && typeof record.required !== 'boolean') {
      throw invalid(`片段 ${id} 的变量 ${name} required 必须是布尔值`)
    }
    const required = record.required === undefined ? fallback === undefined : record.required
    return { name, required, ...(fallback !== undefined ? { default: fallback } : {}) }
  })
}

/**
 * 校验模板结构：if 块必须闭合且不嵌套，占位符与 manifest 变量声明必须一一对应。
 * 任何不一致都在加载阶段失败，避免派发时才暴露。
 */
function assertTemplate(id: string, text: string, variables: readonly PromptVariable[]): void {
  let depth = 0
  for (const match of text.matchAll(IF_TOKEN)) {
    if (match[1] !== undefined) {
      depth += 1
      if (depth > 1) throw invalid(`片段 ${id} 的模板不支持嵌套 if 块`)
    } else {
      depth -= 1
      if (depth < 0) throw invalid(`片段 ${id} 的模板出现多余的 {{/if}}`)
    }
  }
  if (depth !== 0) throw invalid(`片段 ${id} 的模板存在未闭合的 if 块`)

  const declared = new Set(variables.map(item => item.name))
  const used = new Set<string>()
  for (const match of text.matchAll(IF_OPEN)) used.add(match[1])
  for (const match of text.matchAll(VARIABLE)) used.add(match[1])
  for (const name of used) {
    if (!declared.has(name)) throw invalid(`片段 ${id} 使用了未声明的变量 ${name}`)
  }
  for (const name of declared) {
    if (!used.has(name)) throw invalid(`片段 ${id} 声明了未被模板使用的变量 ${name}`)
  }
}

/** 读取并校验一个 Prompt Pack；不做缓存，缓存只由 `loadPromptPack` 负责。 */
export function readPromptPack(root: string): PromptPack {
  const manifestPath = join(root, 'manifest.yaml')
  let raw: string
  try {
    raw = readFileSync(manifestPath, 'utf8')
  } catch {
    throw new PromptPackError('PROMPT_PACK_MISSING', `Prompt Pack manifest 不存在：${manifestPath}`)
  }
  let parsed: unknown
  try {
    parsed = parse(raw)
  } catch (error) {
    throw invalid(`无法解析 Prompt Pack manifest：${error instanceof Error ? error.message : String(error)}`)
  }
  const manifest = asRecord(parsed)
  if (!manifest) throw invalid('Prompt Pack manifest 必须是对象')
  const pack = asString(manifest.pack)?.trim()
  const version = asPositiveInt(manifest.version)
  const budget = asPositiveInt(manifest.budget)
  if (!pack) throw invalid('Prompt Pack manifest 缺少 pack')
  if (!version) throw invalid('Prompt Pack manifest 的 version 必须是正整数')
  if (!budget) throw invalid('Prompt Pack manifest 的 budget 必须是正整数')
  if (!Array.isArray(manifest.fragments) || manifest.fragments.length === 0) {
    throw invalid('Prompt Pack manifest 缺少 fragments')
  }

  const fragments: PromptFragment[] = []
  const byId = new Map<string, PromptFragment>()
  for (const [index, item] of manifest.fragments.entries()) {
    const record = asRecord(item)
    if (!record) throw invalid(`fragments[${index}] 必须是对象`)
    const id = asString(record.id)?.trim()
    if (!id) throw invalid(`fragments[${index}] 缺少 id`)
    if (byId.has(id)) throw new PromptPackError('PROMPT_PACK_DUPLICATE_ID', `Prompt Pack 重复片段 ID：${id}`)
    const fragmentVersion = asPositiveInt(record.version)
    if (!fragmentVersion) throw invalid(`片段 ${id} 的 version 必须是正整数`)
    const type = asString(record.type) as PromptFragmentType | undefined
    if (!type || !FRAGMENT_TYPES.includes(type)) throw invalid(`片段 ${id} 的 type 非法`)
    const appliesTo = asRecord(record.appliesTo)
    if (!appliesTo) throw invalid(`片段 ${id} 缺少 appliesTo`)
    const includes = record.includes === undefined ? [] : record.includes
    if (!Array.isArray(includes) || includes.some(value => typeof value !== 'string')) {
      throw invalid(`片段 ${id} 的 includes 必须是字符串数组`)
    }
    const fragmentBudget = record.budget === undefined ? budget : asPositiveInt(record.budget)
    if (!fragmentBudget) throw invalid(`片段 ${id} 的 budget 必须是正整数`)
    const source = asString(record.source)?.trim()
    if (!source || isAbsolute(source)) throw invalid(`片段 ${id} 的 source 必须是相对包根的路径`)
    const sourcePath = resolve(root, source)
    const relativeSource = relative(root, sourcePath)
    if (!relativeSource || relativeSource.startsWith('..') || isAbsolute(relativeSource)) {
      throw invalid(`片段 ${id} 的 source 越出 Prompt Pack 根目录：${source}`)
    }
    let content: string
    try {
      content = readFileSync(sourcePath, 'utf8')
    } catch {
      throw new PromptPackError('PROMPT_PACK_MISSING', `片段 ${id} 的 Markdown 不存在：${sourcePath}`)
    }
    const text = normalizePromptText(content)
    if (!text) throw invalid(`片段 ${id} 的 Markdown 为空：${source}`)
    const variables = parseVariables(record.variables, id)
    assertTemplate(id, text, variables)
    const fragment: PromptFragment = {
      id,
      version: fragmentVersion,
      type,
      appliesTo,
      includes: [...includes] as string[],
      variables,
      budget: fragmentBudget,
      source,
      text,
      hash: hashPromptText(text),
      order: index,
    }
    fragments.push(fragment)
    byId.set(id, fragment)
  }

  for (const fragment of fragments) {
    for (const included of fragment.includes) {
      if (!byId.has(included)) {
        throw new PromptPackError('PROMPT_PACK_UNKNOWN_ID', `片段 ${fragment.id} 引用了不存在的片段：${included}`)
      }
    }
  }

  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 'done') return
    if (state.get(id) === 'visiting') {
      throw new PromptPackError('PROMPT_PACK_INCLUDE_CYCLE', `Prompt Pack include 循环：${[...path, id].join(' → ')}`)
    }
    state.set(id, 'visiting')
    for (const included of byId.get(id)?.includes ?? []) visit(included, [...path, id])
    state.set(id, 'done')
  }
  for (const fragment of fragments) visit(fragment.id, [])

  return { pack, version, budget, fragments, byId }
}

export function resolvePromptPackRoot(): string {
  try {
    return join(dirname(createRequire(import.meta.url).resolve('dsh-dev-workbench/package.json')), 'prompt-packs')
  } catch {
    throw new PromptPackError('PROMPT_PACK_MISSING', '无法定位 dsh-dev-workbench 包根，Prompt Pack 不可加载')
  }
}

let cached: { root: string; pack: PromptPack } | undefined

export function loadPromptPack(root = resolvePromptPackRoot()): PromptPack {
  if (cached?.root === root) return cached.pack
  const pack = readPromptPack(root)
  cached = { root, pack }
  return pack
}

export function promptPackPluginVersion(): string {
  try {
    const require = createRequire(import.meta.url)
    const metadata = JSON.parse(readFileSync(require.resolve('dsh-dev-workbench/package.json'), 'utf8')) as { version?: unknown }
    return typeof metadata.version === 'string' ? metadata.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

const layerIndex = (type: PromptFragmentType): number => PROMPT_LAYERS.indexOf(type)

const findVariable = (fragment: PromptFragment, name: string): PromptVariable | undefined =>
  fragment.variables.find(item => item.name === name)

function hasValue(fragment: PromptFragment, name: string, values: Record<string, string | undefined>): boolean {
  const provided = values[name]
  if (provided !== undefined && provided.trim() !== '') return true
  const declared = findVariable(fragment, name)
  return Boolean(declared?.default && declared.default.trim() !== '')
}

function resolveValue(fragment: PromptFragment, name: string, values: Record<string, string | undefined>): string {
  const declared = findVariable(fragment, name)
  if (!declared) throw invalid(`片段 ${fragment.id} 使用了未声明的变量 ${name}`)
  const provided = values[name]
  if (provided !== undefined && provided.trim() !== '') return provided
  if (declared.default !== undefined) return declared.default
  if (declared.required) {
    throw new PromptPackError('PROMPT_PACK_MISSING_VARIABLE', `片段 ${fragment.id} 缺少必需变量 ${name}`)
  }
  return ''
}

function renderTemplate(fragment: PromptFragment, values: Record<string, string | undefined>): string {
  let text = fragment.text
  text = text.replace(IF_BLOCK, (_match, name: string, body: string) =>
    hasValue(fragment, name, values) ? body : '')
  text = text.replace(VARIABLE, (_match, name: string) => resolveValue(fragment, name, values))
  return text
}

/**
 * 按固定层顺序组合片段：core → agent → workflow → task → project → team。
 * 请求顺序不决定输出顺序；include 只补齐片段，不改变层级。
 */
export function composePrompt(input: ComposePromptInput, pack = loadPromptPack()): ComposedPrompt {
  if (input.ids.length === 0) throw invalid('至少请求一个 Prompt 片段')
  const duplicate = input.ids.find((id, index) => input.ids.indexOf(id) !== index)
  if (duplicate) throw new PromptPackError('PROMPT_PACK_DUPLICATE_ID', `重复请求片段：${duplicate}`)

  const selected = new Set<string>()
  const visiting = new Set<string>()
  const visit = (id: string): void => {
    if (selected.has(id)) return
    if (visiting.has(id)) throw new PromptPackError('PROMPT_PACK_INCLUDE_CYCLE', `Prompt Pack include 循环：${id}`)
    const fragment = pack.byId.get(id)
    if (!fragment) throw new PromptPackError('PROMPT_PACK_UNKNOWN_ID', `Prompt Pack 不存在片段：${id}`)
    visiting.add(id)
    for (const included of fragment.includes) visit(included)
    visiting.delete(id)
    selected.add(id)
  }
  for (const id of input.ids) visit(id)

  const fragments = pack.fragments
    .filter(fragment => selected.has(fragment.id))
    .sort((left, right) => layerIndex(left.type) - layerIndex(right.type) || left.order - right.order)
  const values = input.variables ?? {}
  const declared = new Set(fragments.flatMap(fragment => fragment.variables.map(item => item.name)))
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && !declared.has(name)) {
      throw new PromptPackError('PROMPT_PACK_UNKNOWN_VARIABLE', `未知变量：${name}`)
    }
  }

  const parts: string[] = []
  for (const fragment of fragments) {
    const text = renderTemplate(fragment, values)
    if (text.length > fragment.budget) {
      throw new PromptPackError(
        'PROMPT_PACK_BUDGET',
        `片段 ${fragment.id} 超预算：${text.length}/${fragment.budget} 字符`,
      )
    }
    if (text) parts.push(text)
  }
  const project = normalizePromptText(input.project ?? '')
  if (project) parts.push(project)
  const team = normalizePromptText(input.team ?? '')
  if (team) parts.push(team)

  const text = parts.join('\n\n').trim()
  const limit = input.maxChars ?? pack.budget
  if (text.length > limit || text.length > pack.budget) {
    const effective = Math.min(limit, pack.budget)
    throw new PromptPackError('PROMPT_PACK_BUDGET', `Prompt Pack 组合超预算：${text.length}/${effective} 字符`)
  }
  return {
    text,
    trace: {
      pack: pack.pack,
      packVersion: pack.version,
      pluginVersion: promptPackPluginVersion(),
      composedHash: hashPromptText(text),
      ...(team && input.teamRevision !== undefined
        ? { teamRules: { revision: input.teamRevision, hash: hashPromptText(team) } }
        : {}),
      fragments: fragments.map(fragment => ({ id: fragment.id, version: fragment.version, hash: fragment.hash })),
    },
  }
}
