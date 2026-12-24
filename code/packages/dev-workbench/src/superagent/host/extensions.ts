import { readdirSync, readFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { parse } from 'yaml'
import type {
  AgentExtensionSet,
  AgentExtensionStatus,
  AgentExtensionView,
  AgentView,
} from '../shared/api.ts'

/** 只读扩展投影：包声明（preset 插件）+ 本包 skills 目录；不写库，不推断平台工具名。 */
interface PresetDeclaration {
  plugins: string[]
  skillGroups: Set<'skills' | 'skills-ui'>
}

interface SkillRecord {
  group: 'skills' | 'skills-ui'
  view: AgentExtensionView
}

const TOOL_LABELS: Record<string, string> = {
  'tool-fs': '文件读写',
  'tool-fs-search': '文件搜索',
  'tool-bash': '命令执行（POSIX）',
  'tool-pwsh': '命令执行（Windows）',
  'tool-jobs': '后台任务',
  'tool-skill': 'Skill 调用',
  'tool-ask-user': '提问',
  'tool-todo': '待办',
  'tool-web': 'Web 访问',
  'workbench-tools': '工作台工具（dsh_dev_*）',
}

const ROOT_TOOLS: AgentExtensionView = {
  id: 'root:superagent',
  kind: 'tool',
  name: 'SuperAgent 工具（根声明）',
  description: 'SuperAgent 根作用域声明；运行时注册及 preset 可见性未上报',
  status: 'unknown',
  source: 'root',
}

function statusOf(value: unknown): AgentExtensionStatus {
  return value === 'unavailable' ? 'unavailable' : value === 'available' ? 'available' : 'unknown'
}

function frontmatter(text: string): Record<string, unknown> {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return {}
  try {
    const value = parse(match[1]) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function readSkills(root: string) {
  const records: SkillRecord[] = []
  const completeGroups = new Set<'skills' | 'skills-ui'>()
  for (const group of ['skills', 'skills-ui'] as const) {
    let entries: Dirent[]
    try {
      entries = readdirSync(join(root, group), { withFileTypes: true })
    } catch {
      continue
    }
    let complete = true
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      let text: string
      try {
        text = readFileSync(join(root, group, entry.name, 'SKILL.md'), 'utf8')
      } catch {
        complete = false
        continue
      }
      const meta = frontmatter(text)
      records.push({
        group,
        view: {
          id: `skill:${group}:${entry.name}`,
          kind: 'skill',
          name: typeof meta.title === 'string' && meta.title.trim()
            ? meta.title.trim()
            : typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : entry.name,
          ...(typeof meta.description === 'string' && meta.description.trim() ? { description: meta.description.trim() } : {}),
          status: 'unknown',
          source: group,
        },
      })
    }
    if (complete) completeGroups.add(group)
  }
  return { records: records.sort((left, right) => left.view.name.localeCompare(right.view.name)), completeGroups }
}

function readDeclarations(root: string): Map<string, PresetDeclaration> | undefined {
  let text: string
  try {
    text = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  } catch {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = parse(text, { logLevel: 'error' })
  } catch {
    return undefined
  }
  const list = Array.isArray(parsed) ? parsed : []
  const presets = new Map<string, PresetDeclaration>()
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const inserted = (item as { insert?: unknown }).insert
    if (!Array.isArray(inserted)) continue
    for (const entry of inserted) {
      if (!entry || typeof entry !== 'object') continue
      const config = (entry as { config?: unknown }).config
      if (!config || typeof config !== 'object') continue
      const id = (config as { id?: unknown }).id
      if (typeof id !== 'string' || !id) continue
      const plugins = Array.isArray((config as { plugins?: unknown }).plugins) ? (config as { plugins: unknown[] }).plugins : []
      const pluginIds: string[] = []
      const skillGroups = new Set<'skills' | 'skills-ui'>()
      for (const plugin of plugins) {
        if (!plugin || typeof plugin !== 'object') continue
        const pluginId = (plugin as { id?: unknown }).id
        if (typeof pluginId !== 'string' || !pluginId) continue
        pluginIds.push(pluginId)
        if (pluginId !== 'skill-filesystem') continue
        const dirs = (plugin as { config?: { customSkillDirs?: unknown } }).config?.customSkillDirs
        for (const value of Array.isArray(dirs) ? dirs : []) {
          const source = typeof value === 'string' ? value : JSON.stringify(value)
          if (source.includes('skills-ui')) skillGroups.add('skills-ui')
          else if (source.includes('skills')) skillGroups.add('skills')
        }
      }
      presets.set(id, { plugins: pluginIds, skillGroups })
    }
  }
  return presets
}

function pluginOf(id: string): AgentExtensionView {
  return {
    id: `plugin:${id}`,
    kind: 'plugin',
    name: id === 'workbench-tools' ? 'workbench-tools（dsh_dev_* 工具集）' : id === 'skill-filesystem' ? 'skill-filesystem（Skills 提供者）' : 'dsh-dev-workbench',
    status: 'unknown',
    source: 'preset',
  }
}

function toolOf(id: string): AgentExtensionView | undefined {
  if (id === 'workbench-tools') {
    return {
      id: 'tool:workbench-tools',
      kind: 'tool',
      name: TOOL_LABELS[id],
      description: '工作台声明的 dsh_dev_* 工具；运行时可用性与项目授权需单独核验',
      status: 'unknown',
      source: 'workbench',
    }
  }
  const label = TOOL_LABELS[id]
  if (!label) return undefined
  const unavailable = (id === 'tool-bash' && process.platform === 'win32') || (id === 'tool-pwsh' && process.platform !== 'win32')
  return {
    id: `tool:${id}`,
    kind: 'tool',
    name: label,
    status: unavailable ? 'unavailable' : 'unknown',
    source: 'preset',
  }
}

/** 纯投影，便于用固定声明/目录夹具测试；生产入口只负责读取包声明。 */
export function agentExtensionsFrom(
  agents: readonly AgentView[],
  declarations: ReadonlyMap<string, PresetDeclaration>,
  skills: readonly SkillRecord[],
  sourceRevision?: string,
  completeSkillGroups: ReadonlySet<'skills' | 'skills-ui'> = new Set(['skills', 'skills-ui']),
): AgentExtensionSet[] {
  return agents.map(agent => {
    const declaration = declarations.get(agent.preset)
    if (!declaration) {
      return {
        agentId: agent.agentId,
        preset: agent.preset,
        skills: [],
        plugins: [],
        tools: [],
        coverage: { skills: 'unknown', plugins: 'unknown', tools: 'unknown' },
        ...(sourceRevision ? { sourceRevision } : {}),
      }
    }
    const agentSkills = skills.filter(skill => declaration.skillGroups.has(skill.group)).map(skill => ({ ...skill.view, status: 'unknown' as const }))
    const plugins: AgentExtensionView[] = [pluginOf('dev-workbench')]
    if (declaration.plugins.includes('workbench-tools')) plugins.push(pluginOf('workbench-tools'))
    if (declaration.plugins.includes('skill-filesystem')) plugins.push(pluginOf('skill-filesystem'))
    const tools = declaration.plugins.map(toolOf).filter((tool): tool is AgentExtensionView => Boolean(tool))
    tools.push({ ...ROOT_TOOLS, status: 'unknown' })
    return {
      agentId: agent.agentId,
      preset: agent.preset,
      skills: agentSkills,
      plugins,
      tools,
      coverage: {
        skills: declaration.skillGroups.size > 0 && [...declaration.skillGroups].every(group => completeSkillGroups.has(group)) ? 'complete' : 'unknown',
        plugins: 'complete',
        tools: 'unknown',
      },
      ...(sourceRevision ? { sourceRevision } : {}),
    }
  })
}

export function resolvePackageRoot(): string | undefined {
  try {
    return dirname(createRequire(import.meta.url).resolve('dsh-dev-workbench/package.json'))
  } catch {
    return undefined
  }
}

/** 生产入口：读取已安装包声明和 skills 目录；失败返回全未知，不伪造。 */
export function buildAgentExtensions(agents: readonly AgentView[], root = resolvePackageRoot()): AgentExtensionSet[] {
  if (!root) return agentExtensionsFrom(agents, new Map(), [])
  try {
    const declarations = readDeclarations(root)
    const skills = readSkills(root)
    return agentExtensionsFrom(agents, declarations ?? new Map(), skills.records, undefined, skills.completeGroups)
  } catch {
    return agentExtensionsFrom(agents, new Map(), [])
  }
}

export { statusOf as agentExtensionStatusOf }
