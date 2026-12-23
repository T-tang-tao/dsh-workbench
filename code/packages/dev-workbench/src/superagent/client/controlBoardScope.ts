export type ControlBoardScope = { kind: 'project' } | { kind: 'work'; workId: string }

export function controlBoardScope(sessionId: string): ControlBoardScope | undefined {
  if (sessionId.startsWith('sa-orchestrator-')) return { kind: 'project' }
  const work = /^sa-work-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(sessionId)
  return work ? { kind: 'work', workId: work[1] } : undefined
}

type WorkProjectContext = { workId: string; sessionId: string; primaryProjectId?: string; projectIds: readonly string[] }

/** No selected/default-project fallback for a Work launch. */
export async function workProjectForSession(getContext: (id: string) => Promise<WorkProjectContext>, sessionId: string): Promise<string | undefined> {
  const scope = controlBoardScope(sessionId)
  if (scope?.kind !== 'work') return undefined
  const context = await getContext(scope.workId)
  if (context.workId !== scope.workId || context.sessionId !== sessionId) return undefined
  return context.primaryProjectId && context.projectIds.includes(context.primaryProjectId) ? context.primaryProjectId : undefined
}