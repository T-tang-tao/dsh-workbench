import { scenarioRegistry } from './builtins.js'

export interface ScenarioPreferenceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface ScenarioPreferences {
  readonly enabled: readonly string[]
  readonly diagnostics: readonly string[]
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
    return scenarioRegistry.resolveEnabled(config.enabled)
  } catch {
    return { ...defaults, diagnostics: ['无法读取场景配置，已使用默认配置。'] }
  }
}

export function writeScenarioPreferences(workspaceRoot: string, requested: readonly string[], storage = browserStorage()): ScenarioPreferences {
  const result = scenarioRegistry.resolveEnabled(requested)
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
