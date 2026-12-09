import type { ScenarioCompositionView, ScenarioCompositionWrite } from '../composition.js'

export function visibleScenarioIds(view: ScenarioCompositionView | undefined, preferredIds: readonly string[]): string[] {
  return view?.enabled.filter(id => preferredIds.includes(id)) ?? []
}

export function compositionWrite(
  workspaceRoot: string,
  projectId: string,
  view: ScenarioCompositionView,
  scope: 'workspace' | 'project',
  requestedIds: readonly string[] | null,
): ScenarioCompositionWrite {
  if (view.projectId !== projectId || (scope === 'project' && !projectId)) {
    throw new Error('当前项目已切换，请重新读取场景组合。')
  }
  return {
    workspaceRoot,
    ...(scope === 'project' ? { projectId } : {}),
    expectedWorkspaceRevision: view.workspaceRevision,
    expectedProjectRevision: scope === 'project' ? view.projectRevision : 0,
    requestedIds: requestedIds === null ? null : [...requestedIds],
  }
}
