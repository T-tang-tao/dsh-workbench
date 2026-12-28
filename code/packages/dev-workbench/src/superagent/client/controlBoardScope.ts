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

export interface ScopedWorkflowNode {
  kind: string
  sessionId?: string
  attempts?: ReadonlyArray<{ sessionId?: string }>
}

export interface ScopedTaskWorkflow {
  ticket: {
    ticketId: string
    projectId: string
    links: ReadonlyArray<{ kind: string; id: string }>
  }
  nodes: ReadonlyArray<ScopedWorkflowNode>
}

export interface ScopedBoardSnapshot {
  projectId: string
  selectedTicketId?: string
  workflow?: { project: { id: string }; tasks: ReadonlyArray<ScopedTaskWorkflow> }
  board?: { project: { id: string }; tasks?: ReadonlyArray<ScopedTaskWorkflow> }
}

export interface ImmersiveConversationTargetInput {
  controllerSessionId: string
  targetSessionId: string
  snapshot: ScopedBoardSnapshot
  /** Explicit ticket selected in the current Work board; when undefined, falls back to snapshot.selectedTicketId. */
  activeTicketId?: string
  /** Optional expected project id for strict project-scope verification. */
  projectId?: string
}

/**
 * Pure production route guard for immersive Work board conversation opens.
 * Allows returning to the exact current Work controller session, or opening a
 * worker session uniquely owned by a single non-orchestrator node (including
 * attempts) of the single active ticket in the current Work and project scope.
 * Never treats raw session prefixes as worker proof.
 */
export function resolveImmersiveConversationTarget(input: ImmersiveConversationTargetInput): string | undefined {
  const { controllerSessionId, targetSessionId, snapshot } = input
  if (typeof controllerSessionId !== 'string' || !controllerSessionId) return undefined
  if (typeof targetSessionId !== 'string' || !targetSessionId) return undefined
  const scope = controlBoardScope(controllerSessionId)
  if (!scope || scope.kind !== 'work') return undefined
  if (targetSessionId === controllerSessionId) return controllerSessionId
  if (controlBoardScope(targetSessionId)) return undefined

  const source = snapshot.workflow ?? snapshot.board
  const snapshotProjectId = snapshot.projectId
  if (!source || !snapshotProjectId || source.project.id !== snapshotProjectId) return undefined
  if (input.projectId && input.projectId !== snapshotProjectId) return undefined

  const activeTicketId = input.activeTicketId !== undefined ? input.activeTicketId : snapshot.selectedTicketId
  if (!activeTicketId) return undefined

  const tasks = source.tasks
  if (!tasks) return undefined
  const matchedTasks = tasks.filter(task => task.ticket.ticketId === activeTicketId)
  if (matchedTasks.length !== 1) return undefined
  const selectedTask = matchedTasks[0]
  if (selectedTask.ticket.projectId !== snapshotProjectId) return undefined
  if (!selectedTask.ticket.links.some(link => link.kind === 'work' && link.id === scope.workId)) return undefined

  const nodeOwnsSession = (node: ScopedWorkflowNode): boolean =>
    node.kind !== 'orchestrator'
    && (node.sessionId === targetSessionId || Boolean(node.attempts?.some(attempt => attempt.sessionId === targetSessionId)))

  const owningTasks = tasks.filter(task => task.nodes.some(nodeOwnsSession))
  if (owningTasks.length !== 1 || owningTasks[0] !== selectedTask) return undefined
  const owningNodes = selectedTask.nodes.filter(nodeOwnsSession)
  if (owningNodes.length !== 1) return undefined

  return targetSessionId
}
