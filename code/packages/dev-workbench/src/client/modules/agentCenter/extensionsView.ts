import type { AgentExtensionSet, AgentExtensionStatus, AgentView } from '../../../superagent/shared/api.js'
import { displayAgentName } from './teamCanvasView.js'

export type ExtensionKind = 'skill' | 'plugin' | 'tool'

export interface ExtensionAgentRef {
  agentId: string
  name: string
}

export interface ExtensionRow {
  key: string
  kind: ExtensionKind
  name: string
  status: AgentExtensionStatus
  source: string
  agents: ExtensionAgentRef[]
}

export interface ExtensionGroup {
  kind: ExtensionKind
  label: string
  rows: ExtensionRow[]
}

const GROUP_LABEL: Record<ExtensionKind, string> = { skill: 'Skills', plugin: '插件', tool: '工具' }
const GROUP_ORDER: ExtensionKind[] = ['skill', 'plugin', 'tool']

function mergeStatus(left: AgentExtensionStatus, right: AgentExtensionStatus): AgentExtensionStatus {
  if (left === 'available' || right === 'available') return 'available'
  if (left === 'unknown' || right === 'unknown') return 'unknown'
  return 'unavailable'
}

/** 按扩展反向聚合：同一扩展被多个 Agent 使用时只出现一行，used-by 去重。 */
export function extensionRows(sets: readonly AgentExtensionSet[], agents: readonly AgentView[]): ExtensionRow[] {
  const names = new Map(agents.map(agent => [agent.agentId, displayAgentName(agent)]))
  const rows = new Map<string, ExtensionRow>()
  for (const set of sets) {
    for (const [kind, items] of [['skill', set.skills], ['plugin', set.plugins], ['tool', set.tools]] as const) {
      for (const item of items) {
        const key = `${kind}:${item.id}`
        const current = rows.get(key)
        const agent = { agentId: set.agentId, name: names.get(set.agentId) ?? set.agentId }
        if (!current) {
          rows.set(key, { key, kind, name: item.name, status: item.status, source: item.source, agents: [agent] })
        } else {
          current.status = mergeStatus(current.status, item.status)
          if (!current.agents.some(existing => existing.agentId === agent.agentId)) current.agents.push(agent)
        }
      }
    }
  }
  return [...rows.values()].sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name))
}

// These are known catalog entries, not runtime capabilities or actual uses.
export function extensionCatalogCounts(sets: readonly AgentExtensionSet[], rows: readonly ExtensionRow[]) {
  const count = (kind: ExtensionKind, key: 'skills' | 'plugins' | 'tools'): number | null => {
    const known = rows.filter(row => row.kind === kind).length
    return known || (sets.length > 0 && sets.every(set => set.coverage[key] === 'complete') ? 0 : null)
  }
  const reported = sets.filter(set => set.skills.length || set.plugins.length || set.tools.length
    || Object.values(set.coverage).some(value => value === 'complete')).length
  return { skills: count('skill', 'skills'), plugins: count('plugin', 'plugins'),
    tools: count('tool', 'tools'), agents: reported || null }
}

export function extensionGroups(rows: readonly ExtensionRow[]): ExtensionGroup[] {
  return GROUP_ORDER.map(kind => ({
    kind,
    label: GROUP_LABEL[kind],
    rows: rows.filter(row => row.kind === kind),
  })).filter(group => group.rows.length > 0)
}

export function extensionKindLabel(kind: ExtensionKind): string {
  return GROUP_LABEL[kind]
}

export function extensionStatusLabel(status: AgentExtensionStatus): string {
  return status === 'available' ? '可用' : status === 'unavailable' ? '不可用' : '未上报'
}

export function extensionStatusTone(status: AgentExtensionStatus): 'green' | 'gray' | 'amber' {
  return status === 'available' ? 'green' : status === 'unavailable' ? 'amber' : 'gray'
}
