import { useEffect, useReducer } from 'react'
import { scenarioRegistry } from '../builtins.js'
import { readScenarioPreferences, readProjectScenarioPreferences, writeScenarioPreferences, writeProjectScenarioPreferences, toggleScenarioPreference, type ScenarioPreferences, type ProjectScenarioPreferences } from '../preferences.js'

const workspaceFallbacks = new Map<string, ScenarioPreferences>()
const projectFallbacks = new Map<string, ProjectScenarioPreferences>()
const changed = 'dsh-scenario-preferences-changed'
/** Share personal display changes across homepage and navigation without writing Host configuration. */
export function useScenarioPreferences(root: string, projectId: string) {
  const [, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => {
    const update = () => refresh()
    window.addEventListener(changed, update)
    window.addEventListener('storage', update)
    return () => { window.removeEventListener(changed, update); window.removeEventListener('storage', update) }
  }, [])
  const projectKey = JSON.stringify([root, projectId])
  const workspacePreferences = workspaceFallbacks.get(root) ?? readScenarioPreferences(root)
  const savedProject = projectFallbacks.get(projectKey)
  const preferences = savedProject && !savedProject.inherited ? savedProject
    : { ...readProjectScenarioPreferences(root, projectId, undefined, workspacePreferences), ...(savedProject ? { ...workspacePreferences, inherited: true, diagnostics: [...workspacePreferences.diagnostics, ...savedProject.diagnostics] } : {}) }
  const write = (scope: 'workspace' | 'project', ids: readonly string[] | null) => {
    if (scope === 'project') {
      const result = writeProjectScenarioPreferences(root, projectId, ids, workspacePreferences)
      if (result.diagnostics.some(message => message.includes('无法保存') || message.includes('保存失败'))) projectFallbacks.set(projectKey, result)
      else projectFallbacks.delete(projectKey)
    } else {
      const result = writeScenarioPreferences(root, ids ?? scenarioRegistry.list().map(item => item.id))
      if (result.diagnostics.some(message => message.includes('无法保存') || message.includes('保存失败'))) workspaceFallbacks.set(root, result)
      else workspaceFallbacks.delete(root)
    }
    window.dispatchEvent(new Event(changed))
  }
  return { preferences, workspacePreferences, projectId, disabled: !root,
    onToggle: (scope: 'workspace' | 'project', id: string, enabled: boolean) => write(scope, toggleScenarioPreference(scope === 'project' ? preferences : workspacePreferences, id, enabled)),
    onReset: (scope: 'workspace' | 'project') => write(scope, scenarioRegistry.list().map(item => item.id)),
    onInherit: () => write('project', null),
  }
}
