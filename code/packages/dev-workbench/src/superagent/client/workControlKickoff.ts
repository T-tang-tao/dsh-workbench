import type { WorkKickoffInput, WorkKickoffReceipt } from '../shared/api.ts'
import type { SessionPromptHooks } from './session.js'

export type WorkControlKickoffErrorOutcome = 'refused' | 'unknown'
export type WorkControlKickoffStatus = 'unknown' | 'accepted' | 'refused'

export interface KickoffCheckpointStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface WorkControlKickoffOptions {
  storage?: KickoffCheckpointStorage | null
  record?: (input: WorkKickoffInput) => Promise<WorkKickoffReceipt>
}

export interface WorkControlKickoffCheckpoint {
  readonly workId: string
  readonly sessionId: string
  readonly requestId: string
  readonly status: WorkControlKickoffStatus
}

type KickoffEntry =
  | { status: 'inflight'; sessionId: string; promise: Promise<void> }
  | { status: 'accepted' | 'refused'; sessionId: string; requestId: string }
  | { status: 'unknown'; sessionId: string; requestId: string; error: Error }

const checkpointKey = (workId: string): string => `dsh.superagent.workKickoff.${workId}`

function kickoffOutcomeOf(error: unknown): WorkControlKickoffErrorOutcome | undefined {
  const outcome = typeof error === 'object' && error !== null ? (error as { kickoffOutcome?: unknown }).kickoffOutcome : undefined
  return outcome === 'refused' || outcome === 'unknown' ? outcome : undefined
}

function resolveDefaultStorage(): KickoffCheckpointStorage | undefined {
  try {
    const store = globalThis.localStorage
    return store && typeof store.getItem === 'function' && typeof store.setItem === 'function' ? store : undefined
  } catch {
    return undefined
  }
}

function parseCheckpoint(raw: string, workId: string): WorkControlKickoffCheckpoint {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('invalid kickoff checkpoint')
  const r = parsed as Record<string, unknown>
  if (
    r.workId !== workId || typeof r.sessionId !== 'string' || !r.sessionId
    || typeof r.requestId !== 'string' || !r.requestId
    || (r.status !== 'unknown' && r.status !== 'accepted' && r.status !== 'refused')
  ) {
    throw new Error('corrupt kickoff checkpoint')
  }
  return { workId, sessionId: r.sessionId, requestId: r.requestId, status: r.status }
}

const writeCheckpoint = (storage: KickoffCheckpointStorage, cp: WorkControlKickoffCheckpoint): void =>
  storage.setItem(checkpointKey(cp.workId), JSON.stringify(cp))

function makeKickoffError(
  message: string,
  outcome: WorkControlKickoffErrorOutcome,
  cause?: unknown,
): Error {
  const error = new Error(message) as Error & {
    kickoffOutcome?: WorkControlKickoffErrorOutcome
    cause?: unknown
  }
  error.kickoffOutcome = outcome
  if (cause !== undefined) error.cause = cause
  return error
}

const storageUnavailableError = (): Error =>
  new Error('本地存储不可用，无法保存启动记录，本次尚未发送启动请求，请检查存储权限后重试。')

const unknownReloadError = (): Error =>
  makeKickoffError('无法确认此工作之前的启动请求是否已送达，请先检查原会话确认状态，避免重复启动。', 'unknown')

const unreadableCheckpointError = (cause: unknown): Error =>
  makeKickoffError('无法读取此工作的启动记录，无法确认之前是否已发送启动请求，请先检查原会话确认状态。', 'unknown', cause)

const mismatchedBindingError = (): Error =>
  makeKickoffError('此工作已绑定到其他主控会话，为避免重复启动已阻止向当前会话发送，请先检查原会话。', 'unknown')

/** Queue the planning turn only for an explicit handoff, not when reopening a conversation. */
export function createWorkControlKickoff(
  prompt: (sessionId: string, text: string, hooks?: SessionPromptHooks) => Promise<void>,
  options?: WorkControlKickoffOptions,
) {
  const entries = new Map<string, KickoffEntry>()
  const persistenceEnabled = options?.storage !== null
  const storage = persistenceEnabled ? (options?.storage ?? resolveDefaultStorage()) : undefined

  return (workId: string, sessionId: string): Promise<void> => {
    let existing = entries.get(workId)
    if (!existing && persistenceEnabled) {
      if (!storage) return Promise.reject(storageUnavailableError())
      try {
        const raw = storage.getItem(checkpointKey(workId))
        if (raw !== null) {
          const cp = parseCheckpoint(raw, workId)
          const loaded: KickoffEntry = cp.status === 'unknown'
            ? { status: 'unknown', sessionId: cp.sessionId, requestId: cp.requestId, error: unknownReloadError() }
            : { status: cp.status, sessionId: cp.sessionId, requestId: cp.requestId }
          existing = loaded
          entries.set(workId, loaded)
        }
      } catch (error) {
        return Promise.reject(unreadableCheckpointError(error))
      }
    }
    if (existing) {
      if (existing.sessionId !== sessionId) {
        return Promise.reject(mismatchedBindingError())
      }
      if (existing.status === 'inflight') return existing.promise
      if (existing.status === 'accepted') return Promise.resolve()
      if (existing.status === 'unknown') return Promise.reject(existing.error)
    }
    const previous = existing
    const message = [
      `请开始规划已绑定的工作 ${workId}。从当前 Work 上下文读取目标、项目和场景；不得新建 Work。`,
      '目标和关键约束足够时，本轮直接调用 dsh_superagent_draft 生成看板草稿，让用户看到流程、角色和验收条件；不要先在对话要求批准才展示。只有确实缺关键输入才提具体问题，保留页面建单、审批和派发门禁。',
    ].join('\n')
    let requestId = ''
    let accepted = false
    const persistBestEffort = (status: WorkControlKickoffStatus): void => {
      if (!storage || !requestId) return
      try { writeCheckpoint(storage, { workId, sessionId, requestId, status }) } catch { /* keep prior fail-closed checkpoint */ }
    }
    let reserved = false
    const finish = async (status: 'accepted' | 'refused') => {
      if (!reserved || !options?.record) return
      // A lost acknowledgement leaves the Host reservation unknown. Never authorize a resend.
      await options.record({ workId, sessionId, requestId, status }).catch(() => undefined)
    }
    const hooks: SessionPromptHooks = {
      beforeSend(nextRequestId) {
        if (!nextRequestId) throw new Error('缺少启动请求标识，本次尚未发送启动请求。')
        requestId = nextRequestId
        if (persistenceEnabled) {
          if (!storage) throw storageUnavailableError()
          writeCheckpoint(storage, { workId, sessionId, requestId, status: 'unknown' })
        }
        if (options?.record) {
          return options.record({ workId, sessionId, requestId, status: 'unknown' }).then(receipt => {
            if (receipt.workId !== workId || receipt.sessionId !== sessionId) throw mismatchedBindingError()
            if (!receipt.send && receipt.status === 'accepted') {
              requestId = receipt.requestId
              accepted = true
              persistBestEffort('accepted')
              throw new Error('原启动请求已受理')
            }
            if (!receipt.send || receipt.requestId !== requestId || receipt.status !== 'unknown') throw unknownReloadError()
            reserved = true
          }, cause => { throw makeKickoffError('启动记录无法确认，请核对原会话。', 'unknown', cause) })
        }
      },
      onAccept() {
        accepted = true
        persistBestEffort('accepted')
      },
    }
    const sending = Promise.resolve()
      .then(() => prompt(sessionId, message, hooks))
      .then(
        async () => {
          await finish('accepted')
          entries.set(workId, { status: 'accepted', sessionId, requestId })
          if (!accepted) persistBestEffort('accepted')
        },
        async error => {
          if (accepted) {
            await finish('accepted')
            entries.set(workId, { status: 'accepted', sessionId, requestId })
            return
          }
          const outcome = kickoffOutcomeOf(error)
          if (outcome === 'refused') {
            await finish('refused')
            entries.set(workId, { status: 'refused', sessionId, requestId })
            persistBestEffort('refused')
          } else if (outcome === 'unknown' || reserved) {
            const latched = error instanceof Error ? error : new Error(String(error))
            entries.set(workId, { status: 'unknown', sessionId, requestId, error: latched })
          } else if (previous) {
            entries.set(workId, previous)
          } else {
            entries.delete(workId)
          }
          throw error
        },
      )
    entries.set(workId, { status: 'inflight', sessionId, promise: sending })
    return sending
  }
}
