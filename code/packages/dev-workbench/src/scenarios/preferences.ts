import { scenarioRegistry } from './builtins.js'

export interface ScenarioPreferenceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface ScenarioPreferences {
  readonly enabled: readonly string[]
  readonly diagnostics: readonly string[]
  /** Raw valid requested IDs, including IDs from a newer plugin version. */
  readonly requested?: readonly string[]
}

/** Preserve unknown IDs when editing known IDs; unknown IDs remain diagnostic and never enabled. */
function resolveRequested(requested: unknown): ScenarioPreferences {
  const resolved = scenarioRegistry.resolveEnabled(requested)
  if (!Array.isArray(requested) || requested.some(id => typeof id !== 'string')) return resolved
  return { ...resolved, requested: [...new Set<string>(requested)] }
}

const keyOf = (workspaceRoot: string): string => 'dsh.workbench.scenarios.v1:' + workspaceRoot
function browserStorage(): ScenarioPreferenceStorage | undefined {
  try { return (globalThis as typeof globalThis & { localStorage?: ScenarioPreferenceStorage }).localStorage } catch { return undefined }
}

export function readScenarioPreferences(workspaceRoot: string, storage = browserStorage()): ScenarioPreferences {
  const defaults = scenarioRegistry.resolveEnabled(undefined)
  if (!workspaceRoot || !storage) return defaults
  try {
    const raw = storage.getItem(keyOf(workspaceRoot))
    if (raw === null) return defaults
    const config: unknown = JSON.parse(raw)
    if (!config || typeof config !== 'object' || !('schemaVersion' in config) || config.schemaVersion !== 1 || !('enabled' in config)) {
      return { ...defaults, diagnostics: ['场景配置版本无效，已使用默认配置。'] }
    }
    return resolveRequested(config.enabled)
  } catch {
    return { ...defaults, diagnostics: ['无法读取场景配置，已使用默认配置。'] }
  }
}

export function writeScenarioPreferences(workspaceRoot: string, requested: readonly string[], storage = browserStorage()): ScenarioPreferences {
  const result = resolveRequested(requested)
  if (!workspaceRoot || !storage) return { ...result, diagnostics: [...result.diagnostics, '场景配置仅在当前页面生效，无法保存。'] }
  try {
    storage.setItem(keyOf(workspaceRoot), JSON.stringify({ schemaVersion: 1, enabled: requested }))
    return result
  } catch {
    return { ...result, diagnostics: [...result.diagnostics, '场景配置仅在当前页面生效，保存失败。'] }
  }
}

export function toggleScenario(enabled: readonly string[], id: string, checked: boolean): readonly string[] {
  if (!scenarioRegistry.get(id)) return enabled
  const next = new Set(enabled)
  if (checked) {
    const add = (key: string): void => {
      next.add(key)
      for (const dependency of scenarioRegistry.get(key)?.dependencies ?? []) add(dependency)
    }
    add(id)
  } else {
    next.delete(id)
  }
  return scenarioRegistry.resolveEnabled([...next]).enabled
}

/** Ordinary edits preserve forward-compatible IDs; explicit reset/inherit may discard them. */
export function toggleScenarioPreference(preferences: ScenarioPreferences, id: string, checked: boolean): readonly string[] {
  const unknown = (preferences.requested ?? []).filter(key => !scenarioRegistry.get(key))
  return [...toggleScenario(preferences.enabled, id, checked), ...unknown]
}

/** A project may override display preferences; null means inherit, [] means explicitly hide all. */
export interface ProjectScenarioPreferences extends ScenarioPreferences {
  readonly inherited: boolean
}
const projectKeyOf = (workspaceRoot: string, projectId: string): string =>
  'dsh.workbench.scenarios.project.v1:' + JSON.stringify([workspaceRoot, projectId])

export function readProjectScenarioPreferences(workspaceRoot: string, projectId: string, storage = browserStorage(), fallback = readScenarioPreferences(workspaceRoot, storage)): ProjectScenarioPreferences {
  const inherited = { ...fallback, inherited: true }
  if (!workspaceRoot || !projectId || !storage) return inherited
  try {
    const raw = storage.getItem(projectKeyOf(workspaceRoot, projectId))
    if (raw === null) return inherited
    const data: unknown = JSON.parse(raw)
    if (!data || typeof data !== 'object' || !('schemaVersion' in data) || data.schemaVersion !== 1 || !('enabled' in data)) {
      return { ...inherited, diagnostics: [...fallback.diagnostics, '项目场景配置版本无效，已继承工作区配置。'] }
    }
    if (data.enabled === null) return inherited
    if (!Array.isArray(data.enabled) || data.enabled.some(id => typeof id !== 'string')) {
      return { ...inherited, diagnostics: [...fallback.diagnostics, '项目场景配置无效，已继承工作区配置。'] }
    }
    return { ...resolveRequested(data.enabled), inherited: false }
  } catch {
    return { ...inherited, diagnostics: [...fallback.diagnostics, '无法读取项目场景配置，已继承工作区配置。'] }
  }
}

export function writeProjectScenarioPreferences(workspaceRoot: string, projectId: string, requested: readonly string[] | null, fallback: ScenarioPreferences, storage = browserStorage()): ProjectScenarioPreferences {
  const result: ProjectScenarioPreferences = requested === null
    ? { ...fallback, inherited: true }
    : { ...resolveRequested(requested), inherited: false }
  if (!workspaceRoot || !projectId || !storage) return { ...result, diagnostics: [...result.diagnostics, '项目场景配置仅在当前页面生效，无法保存。'] }
  try {
    storage.setItem(projectKeyOf(workspaceRoot, projectId), JSON.stringify({ schemaVersion: 1, enabled: requested }))
    return result
  } catch {
    return { ...result, diagnostics: [...result.diagnostics, '项目场景配置仅在当前页面生效，保存失败。'] }
  }
}
