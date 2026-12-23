import { controlBoardScope } from './controlBoardScope.js'

export type WorkSessionDetail = { workId: string; sessionId: string }

export function resolveWorkSession(workId: string, work: { workId: string; mainControl?: { sessionId: string } } | null): string | null {
  const sessionId = work?.mainControl?.sessionId
  if (!sessionId || work?.workId !== workId) return null
  const scope = controlBoardScope(sessionId)
  return scope?.kind === 'work' && scope.workId === workId ? sessionId : null
}

export function visibleWorkConversation(workId: string, controller: string | null, detail: WorkSessionDetail | null): string | null {
  return controller && detail?.workId === workId ? detail.sessionId : controller
}
