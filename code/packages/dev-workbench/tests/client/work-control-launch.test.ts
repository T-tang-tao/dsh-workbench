import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import type { SessionPromptHooks } from '../../src/superagent/client/session.js'
import {
  createWorkControlKickoff,
  type KickoffCheckpointStorage,
} from '../../src/superagent/client/workControlKickoff.js'

const SUPERAGENT_CLIENT_INDEX = fileURLToPath(
  new URL('../../src/superagent/client/index.ts', import.meta.url),
)

type PromptRemoteResult =
  | { ok: true; value?: { accepted?: boolean } & Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } }

interface MockBeginSubmissionInput {
  mode: 'queue' | 'steer'
  text: string
  attachments: readonly unknown[]
  onAccept?: () => void
}

interface MockSubmissionHandle {
  readonly requestId: string
  abandon(): void
}

interface MockSessionBinding {
  binding: {
    session: {
      beginSubmission(input: MockBeginSubmissionInput): MockSubmissionHandle
      prompt(
        content: ReadonlyArray<{ type: 'text'; text: string }>,
        mode: string,
        signal?: AbortSignal,
        requestId?: string,
      ): Promise<PromptRemoteResult>
    }
  }
}

interface MockScoped {
  sessions: {
    using(
      sessionId: string,
      options: { source: string },
      callback: (reference: MockSessionBinding) => Promise<unknown>,
    ): Promise<unknown>
  }
}

function createMemoryStorage(options?: { failSet?: boolean; failGet?: boolean }) {
  const data = new Map<string, string>()
  let failSet = options?.failSet ?? false
  let failGet = options?.failGet ?? false
  const storage: KickoffCheckpointStorage = {
    getItem(key: string): string | null {
      if (failGet) throw new Error('storage read failed')
      return data.has(key) ? data.get(key)! : null
    },
    setItem(key: string, value: string): void {
      if (failSet) throw new Error('QuotaExceededError: storage write failed')
      data.set(key, value)
    },
  }
  return {
    storage,
    data,
    setFailSet(next: boolean) { failSet = next },
    setFailGet(next: boolean) { failGet = next },
  }
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }
  return undefined
}

function extractIndexPromptSource(): string {
  const sourceText = readFileSync(SUPERAGENT_CLIENT_INDEX, 'utf8')
  const sourceFile = ts.createSourceFile(
    SUPERAGENT_CLIENT_INDEX,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  )
  let promptSnippet: string | undefined

  const visit = (node: ts.Node): void => {
    if (promptSnippet) return
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'services'
      && node.initializer
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      const sessionsProp = node.initializer.properties.find(
        (prop): prop is ts.PropertyAssignment =>
          ts.isPropertyAssignment(prop)
          && propertyNameText(prop.name) === 'sessions'
          && ts.isObjectLiteralExpression(prop.initializer),
      )
      if (sessionsProp && ts.isObjectLiteralExpression(sessionsProp.initializer)) {
        const promptProp = sessionsProp.initializer.properties.find(
          prop =>
            (ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop))
            && propertyNameText(prop.name) === 'prompt',
        )
        if (promptProp && ts.isPropertyAssignment(promptProp)) {
          promptSnippet = `const prompt = ${promptProp.initializer.getText(sourceFile)};\nreturn prompt;`
          return
        }
        if (promptProp && ts.isMethodDeclaration(promptProp)) {
          promptSnippet = `const sessions = { ${promptProp.getText(sourceFile)} };\nreturn sessions.prompt;`
          return
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  if (!promptSnippet) {
    throw new Error('Could not locate services.sessions.prompt in src/superagent/client/index.ts')
  }
  return promptSnippet
}

function loadIndexPromptAdapter(
  scoped: MockScoped,
): (sessionId: string, text: string, hooks?: SessionPromptHooks) => Promise<void> {
  const tsSnippet = extractIndexPromptSource()
  const transpiled = ts.transpileModule(tsSnippet, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  })
  const factory = new Function('scoped', transpiled.outputText) as (
    scoped: MockScoped,
  ) => (sessionId: string, text: string, hooks?: SessionPromptHooks) => Promise<void>
  return factory(scoped)
}

interface PromptCallContext {
  sessionId: string
  content: ReadonlyArray<{ type: 'text'; text: string }>
  mode: string
  signal: AbortSignal | undefined
  requestId: string | undefined
  triggerAccept: () => void
}

function createMockScoped(
  promptImpl: (ctx: PromptCallContext) => Promise<PromptRemoteResult>,
) {
  let seq = 0
  const usedSessionIds: string[] = []
  const abandonedRequestIds: string[] = []
  const onAcceptByRequestId = new Map<string, () => void>()

  const beginSubmission = vi.fn((input: MockBeginSubmissionInput): MockSubmissionHandle => {
    seq += 1
    const requestId = `req-${seq}`
    if (input.onAccept) onAcceptByRequestId.set(requestId, input.onAccept)
    return {
      requestId,
      abandon: vi.fn(() => {
        abandonedRequestIds.push(requestId)
      }),
    }
  })

  const sessionPrompt = vi.fn(
    (
      content: ReadonlyArray<{ type: 'text'; text: string }>,
      mode: string,
      signal?: AbortSignal,
      requestId?: string,
    ) => {
      const activeSessionId = usedSessionIds[usedSessionIds.length - 1] ?? ''
      const triggerAccept = () => {
        if (requestId) onAcceptByRequestId.get(requestId)?.()
      }
      return promptImpl({ sessionId: activeSessionId, content, mode, signal, requestId, triggerAccept })
    },
  )

  const using = vi.fn(
    async (
      sessionId: string,
      options: { source: string },
      callback: (reference: MockSessionBinding) => Promise<unknown>,
    ) => {
      usedSessionIds.push(sessionId)
      expect(options).toEqual({ source: 'testWorkbenchTask' })
      return await callback({
        binding: {
          session: {
            beginSubmission,
            prompt: sessionPrompt,
          },
        },
      })
    },
  )
  return {
    scoped: { sessions: { using } } satisfies MockScoped,
    beginSubmission,
    sessionPrompt,
    using,
    usedSessionIds,
    abandonedRequestIds,
  }
}

describe('work control kickoff (explicit no-storage unit tests)', () => {
  it('queues the existing Work once, including concurrent retries', async () => {
    const send = vi.fn(async (_sessionId: string, _text: string) => undefined)
    const begin = createWorkControlKickoff(send, { storage: null })
    await Promise.all([begin('work-1', 'session-1'), begin('work-1', 'session-1')])
    await begin('work-1', 'session-1')
    expect(send).toHaveBeenCalledExactlyOnceWith('session-1', expect.stringContaining('work-1'), expect.any(Object))
    expect(send.mock.calls[0][1]).toContain('不得新建 Work')
  })

  it('reports queue failure and can retry the same Work', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('queue offline')).mockResolvedValueOnce(undefined)
    const begin = createWorkControlKickoff(send, { storage: null })
    await expect(begin('work-1', 'session-1')).rejects.toThrow('queue offline')
    await begin('work-1', 'session-1')
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('work control kickoff with actual index.ts prompt adapter', () => {
  it('deduplicates same Work + session when RemoteResult explicitly returns accepted: true, including concurrent calls', async () => {
    let release!: (result: PromptRemoteResult) => void
    const inflight = new Promise<PromptRemoteResult>(resolve => {
      release = resolve
    })
    const mem = createMemoryStorage()
    const mock = createMockScoped(() => inflight)
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    const pending = Promise.all([
      begin('work-1', 'session-1'),
      begin('work-1', 'session-1'),
    ])
    release({ ok: true, value: { accepted: true } })
    await pending
    await begin('work-1', 'session-1')

    expect(mock.beginSubmission).toHaveBeenCalledTimes(1)
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(mock.sessionPrompt).toHaveBeenCalledWith(
      [{ type: 'text', text: expect.stringContaining('work-1') }],
      'queue',
      undefined,
      'req-1',
    )
    expect(mock.usedSessionIds).toEqual(['session-1'])
    expect(mock.abandonedRequestIds).toEqual([])
  })

  it('passes real beginSubmission requestId as prompt 4th arg and writes metadata-only checkpoint before send', async () => {
    const mem = createMemoryStorage()
    let checkpointDuringSend: Record<string, unknown> | undefined
    const mock = createMockScoped(async ({ requestId }) => {
      const raw = mem.data.get('dsh.superagent.workKickoff.work-meta')
      expect(raw).toBeTruthy()
      checkpointDuringSend = JSON.parse(raw!) as Record<string, unknown>
      expect(requestId).toBe('req-1')
      return { ok: true, value: { accepted: true } }
    })
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await begin('work-meta', 'session-meta')

    expect(mock.beginSubmission).toHaveBeenCalledWith({
      mode: 'queue',
      text: expect.stringContaining('work-meta'),
      attachments: [],
      onAccept: expect.any(Function),
    })
    expect(checkpointDuringSend).toEqual({
      workId: 'work-meta',
      sessionId: 'session-meta',
      requestId: 'req-1',
      status: 'unknown',
    })
    expect(Object.keys(checkpointDuringSend!).sort()).toEqual(['requestId', 'sessionId', 'status', 'workId'])
    const finalCheckpoint = JSON.parse(mem.data.get('dsh.superagent.workKickoff.work-meta')!) as Record<string, unknown>
    expect(finalCheckpoint).toEqual({
      workId: 'work-meta',
      sessionId: 'session-meta',
      requestId: 'req-1',
      status: 'accepted',
    })
    expect(mock.abandonedRequestIds).toEqual([])
  })

  it('rejects explicit RemoteResult refusal (gateway/bad-request) instead of caching false success', async () => {
    const mem = createMemoryStorage()
    const mock = createMockScoped(async () => ({
      ok: false,
      error: { code: 'gateway/bad-request', message: 'invalid prompt payload' },
    }))
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await expect(begin('work-1', 'session-1')).rejects.toThrow(/gateway\/bad-request|invalid prompt payload/)
    await expect(begin('work-1', 'session-1')).rejects.toThrow(/gateway\/bad-request|invalid prompt payload/)
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(2)
    expect(mock.usedSessionIds).toEqual(['session-1', 'session-1'])
    expect(mock.abandonedRequestIds).toEqual([])
  })

  it('marks kickoff successful only when RemoteResult explicitly returns accepted: true', async () => {
    const mem = createMemoryStorage()
    const responses: PromptRemoteResult[] = [
      { ok: true, value: { accepted: false } },
      { ok: true, value: {} },
      { ok: true, value: { accepted: true } },
    ]
    const mock = createMockScoped(async () => responses.shift() ?? { ok: true, value: { accepted: true } })
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await expect(begin('work-1', 'session-1')).rejects.toBeInstanceOf(Error)
    await expect(begin('work-1', 'session-1')).rejects.toBeInstanceOf(Error)
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(1)

    await expect(begin('work-2', 'session-2')).rejects.toBeInstanceOf(Error)
    await expect(begin('work-2', 'session-2')).rejects.toBeInstanceOf(Error)
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(2)

    await begin('work-3', 'session-3')
    await begin('work-3', 'session-3')
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(3)
    expect(mock.usedSessionIds).toEqual(['session-1', 'session-2', 'session-3'])
  })

  it('retries only the failed Work on the same session without affecting already-accepted Works', async () => {
    const mem = createMemoryStorage()
    let work1Attempts = 0
    const mock = createMockScoped(async ({ sessionId }) => {
      if (sessionId === 'session-2') return { ok: true, value: { accepted: true } }
      work1Attempts += 1
      if (work1Attempts === 1) {
        return {
          ok: false,
          error: { code: 'gateway/bad-request', message: 'owner rejected prompt' },
        }
      }
      return { ok: true, value: { accepted: true } }
    })
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await begin('work-2', 'session-2')
    await expect(begin('work-1', 'session-1')).rejects.toThrow(/gateway\/bad-request|owner rejected prompt/)

    await begin('work-2', 'session-2')
    await begin('work-1', 'session-1')
    await begin('work-1', 'session-1')

    expect(mock.sessionPrompt).toHaveBeenCalledTimes(3)
    expect(mock.usedSessionIds).toEqual(['session-2', 'session-1', 'session-1'])
  })

  it('classifies definite refusal (gateway/bad-request) as retryable vs transport-unknown (gateway/internal) as non-resending until explicit recovery', async () => {
    const mem = createMemoryStorage()
    let refusedAttempts = 0
    const mock = createMockScoped(async ({ sessionId }) => {
      if (sessionId === 'session-refused') {
        refusedAttempts += 1
        if (refusedAttempts === 1) {
          return {
            ok: false,
            error: { code: 'gateway/bad-request', message: 'owner refused kickoff' },
          }
        }
        return { ok: true, value: { accepted: true } }
      }
      if (sessionId === 'session-unknown') {
        return {
          ok: false,
          error: { code: 'gateway/internal', message: 'gateway transport interrupted before receipt' },
        }
      }
      return { ok: true, value: { accepted: true } }
    })
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await expect(begin('work-refused', 'session-refused')).rejects.toThrow(/gateway\/bad-request|owner refused kickoff/)
    await begin('work-refused', 'session-refused')

    await expect(begin('work-unknown', 'session-unknown')).rejects.toThrow(
      /gateway\/internal|gateway transport interrupted before receipt/,
    )
    await expect(begin('work-unknown', 'session-unknown')).rejects.toBeInstanceOf(Error)

    await begin('work-other', 'session-other')

    expect(mock.usedSessionIds).toEqual([
      'session-refused',
      'session-refused',
      'session-unknown',
      'session-other',
    ])
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(4)
  })

  it('latches transport error thrown after session.prompt invocation as unknown while keeping pre-invoke errors retryable', async () => {
    const mem = createMemoryStorage()
    let preInvokeFailures = 0
    const mock = createMockScoped(async ({ sessionId }) => {
      if (sessionId === 'session-thrown') {
        throw new Error('transport closed after prompt dispatch')
      }
      return { ok: true, value: { accepted: true } }
    })
    const baseUsing = mock.scoped.sessions.using
    const wrappedUsing = vi.fn(
      async (
        sessionId: string,
        options: { source: string },
        callback: (reference: MockSessionBinding) => Promise<unknown>,
      ) => {
        if (sessionId === 'session-pre' && preInvokeFailures === 0) {
          preInvokeFailures += 1
          throw new Error('session binding unavailable before invoke')
        }
        return await baseUsing(sessionId, options, callback)
      },
    )
    const begin = createWorkControlKickoff(
      loadIndexPromptAdapter({ sessions: { using: wrappedUsing } }),
      { storage: mem.storage },
    )

    await expect(begin('work-pre', 'session-pre')).rejects.toThrow(
      'session binding unavailable before invoke',
    )
    await begin('work-pre', 'session-pre')

    await expect(begin('work-thrown', 'session-thrown')).rejects.toThrow(
      'transport closed after prompt dispatch',
    )
    await expect(begin('work-thrown', 'session-thrown')).rejects.toThrow(
      'transport closed after prompt dispatch',
    )

    expect(wrappedUsing).toHaveBeenCalledTimes(3)
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(2)
    expect(mock.usedSessionIds).toEqual(['session-pre', 'session-thrown'])
  })

  it('rejects kickoff when the same Work ID is called with a changed session binding', async () => {
    const mem = createMemoryStorage()
    let releaseInflight!: (result: PromptRemoteResult) => void
    const inflight = new Promise<PromptRemoteResult>(resolve => {
      releaseInflight = resolve
    })
    const mock = createMockScoped(async ({ sessionId }) => {
      if (sessionId === 'session-inflight-1') return await inflight
      if (sessionId === 'session-unknown-1') {
        return {
          ok: false,
          error: { code: 'cancelled', message: 'prompt cancelled in flight' },
        }
      }
      return { ok: true, value: { accepted: true } }
    })
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await begin('work-accepted', 'session-a')
    const acceptedMismatch = await begin('work-accepted', 'session-b').catch((err: unknown) => err)
    expect(acceptedMismatch).toBeInstanceOf(Error)
    expect((acceptedMismatch as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((acceptedMismatch as Error).message).toContain('已绑定到其他主控会话')
    expect((acceptedMismatch as Error).message).not.toMatch(/work-accepted|session-a|session-b/)
    await begin('work-accepted', 'session-a')

    await expect(begin('work-unknown', 'session-unknown-1')).rejects.toThrow(
      /cancelled|prompt cancelled in flight/,
    )
    const unknownMismatch = await begin('work-unknown', 'session-unknown-2').catch((err: unknown) => err)
    expect(unknownMismatch).toBeInstanceOf(Error)
    expect((unknownMismatch as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((unknownMismatch as Error).message).toContain('已绑定到其他主控会话')
    expect((unknownMismatch as Error).message).not.toMatch(/work-unknown|session-unknown-1|session-unknown-2/)

    const inflightCall = begin('work-inflight', 'session-inflight-1')
    const inflightMismatch = await begin('work-inflight', 'session-inflight-2').catch((err: unknown) => err)
    expect(inflightMismatch).toBeInstanceOf(Error)
    expect((inflightMismatch as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((inflightMismatch as Error).message).toContain('已绑定到其他主控会话')
    expect((inflightMismatch as Error).message).not.toMatch(/work-inflight|session-inflight-1|session-inflight-2/)
    releaseInflight({ ok: true, value: { accepted: true } })
    await inflightCall

    expect(mock.usedSessionIds).toEqual([
      'session-a',
      'session-unknown-1',
      'session-inflight-1',
    ])
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(3)
  })

  it('prevents replay across reload (new service instance) when persisted checkpoint is unknown or accepted', async () => {
    const mem = createMemoryStorage()
    const mock1 = createMockScoped(async ({ sessionId }) => {
      if (sessionId === 'session-unknown') {
        return { ok: false, error: { code: 'gateway/internal', message: 'lost receipt' } }
      }
      return { ok: true, value: { accepted: true } }
    })
    const instance1 = createWorkControlKickoff(loadIndexPromptAdapter(mock1.scoped), { storage: mem.storage })

    await expect(instance1('work-u', 'session-unknown')).rejects.toThrow(/gateway\/internal|lost receipt/)
    await instance1('work-a', 'session-accepted')

    // Simulate reload: fresh service instance reading the same storage.
    const mock2 = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const instance2 = createWorkControlKickoff(loadIndexPromptAdapter(mock2.scoped), { storage: mem.storage })

    const unknownReloadErr = await instance2('work-u', 'session-unknown').catch((err: unknown) => err)
    expect(unknownReloadErr).toBeInstanceOf(Error)
    expect((unknownReloadErr as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((unknownReloadErr as Error).message).toContain('原会话')
    expect((unknownReloadErr as Error).message).not.toMatch(/work-u|session-unknown|req-/)

    await instance2('work-a', 'session-accepted')
    const mismatchReloadErr = await instance2('work-a', 'session-other').catch((err: unknown) => err)
    expect(mismatchReloadErr).toBeInstanceOf(Error)
    expect((mismatchReloadErr as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((mismatchReloadErr as Error).message).toContain('已绑定到其他主控会话')
    expect((mismatchReloadErr as Error).message).not.toMatch(/work-a|session-accepted|session-other/)

    // Corrupt and unreadable persisted checkpoints must also fail closed with kickoffOutcome=unknown and no raw IDs.
    mem.data.set('dsh.superagent.workKickoff.work-corrupt', '{not-valid-json')
    const corruptErr = await instance2('work-corrupt', 'session-corrupt').catch((err: unknown) => err)
    expect(corruptErr).toBeInstanceOf(Error)
    expect((corruptErr as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((corruptErr as Error).message).toContain('无法读取此工作的启动记录')
    expect((corruptErr as Error).message).not.toMatch(/work-corrupt|session-corrupt/)

    mem.setFailGet(true)
    const unreadableErr = await instance2('work-unreadable', 'session-unreadable').catch((err: unknown) => err)
    expect(unreadableErr).toBeInstanceOf(Error)
    expect((unreadableErr as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((unreadableErr as Error).message).toContain('无法读取此工作的启动记录')
    expect((unreadableErr as Error).message).not.toMatch(/work-unreadable|session-unreadable/)
    mem.setFailGet(false)

    expect(mock2.using).not.toHaveBeenCalled()
    expect(mock2.beginSubmission).not.toHaveBeenCalled()
    expect(mock2.sessionPrompt).not.toHaveBeenCalled()
  })

  it('fails closed before send and abandons submission when checkpoint cannot persist or storage is unavailable', async () => {
    const mem = createMemoryStorage({ failSet: true })
    const mock = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const begin = createWorkControlKickoff(loadIndexPromptAdapter(mock.scoped), { storage: mem.storage })

    await expect(begin('work-fail', 'session-1')).rejects.toThrow(/QuotaExceededError|storage write failed/)
    expect(mock.beginSubmission).toHaveBeenCalledTimes(1)
    expect(mock.abandonedRequestIds).toEqual(['req-1'])
    expect(mock.sessionPrompt).not.toHaveBeenCalled()

    // Once storage recovers, retrying works because prompt was never invoked.
    mem.setFailSet(false)
    await begin('work-fail', 'session-1')
    expect(mock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(mock.sessionPrompt).toHaveBeenCalledWith(
      [{ type: 'text', text: expect.stringContaining('work-fail') }],
      'queue',
      undefined,
      'req-2',
    )

    // Default storage unavailable (no localStorage in node test env) must fail closed as a safe local failure before send.
    const noStoreMock = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const beginNoStore = createWorkControlKickoff(loadIndexPromptAdapter(noStoreMock.scoped))
    const noStoreErr = await beginNoStore('work-nostore', 'session-1').catch((err: unknown) => err)
    expect(noStoreErr).toBeInstanceOf(Error)
    expect((noStoreErr as { kickoffOutcome?: string }).kickoffOutcome).toBeUndefined()
    expect((noStoreErr as Error).message).toContain('本地存储不可用')
    expect((noStoreErr as Error).message).toContain('尚未发送')
    expect((noStoreErr as Error).message).not.toMatch(/work-nostore|session-1/)
    expect(noStoreMock.using).not.toHaveBeenCalled()
    expect(noStoreMock.sessionPrompt).not.toHaveBeenCalled()
  })

  it('keeps exact session binding after definite refusal across same instance and reload', async () => {
    const mem = createMemoryStorage()
    let attempts = 0
    const mock1 = createMockScoped(async () => {
      attempts += 1
      return { ok: false, error: { code: 'gateway/bad-request', message: 'validation failed' } }
    })
    const instance1 = createWorkControlKickoff(loadIndexPromptAdapter(mock1.scoped), { storage: mem.storage })

    await expect(instance1('work-ref', 'session-1')).rejects.toThrow(/gateway\/bad-request|validation failed/)
    const refMismatch1 = await instance1('work-ref', 'session-2').catch((err: unknown) => err)
    expect(refMismatch1).toBeInstanceOf(Error)
    expect((refMismatch1 as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((refMismatch1 as Error).message).toContain('已绑定到其他主控会话')
    expect((refMismatch1 as Error).message).not.toMatch(/work-ref|session-1|session-2/)
    expect(attempts).toBe(1)

    // Reload: still rejects changed binding, allows retry on exact same binding.
    const mock2 = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const instance2 = createWorkControlKickoff(loadIndexPromptAdapter(mock2.scoped), { storage: mem.storage })

    const refMismatch2 = await instance2('work-ref', 'session-2').catch((err: unknown) => err)
    expect(refMismatch2).toBeInstanceOf(Error)
    expect((refMismatch2 as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((refMismatch2 as Error).message).toContain('已绑定到其他主控会话')
    expect((refMismatch2 as Error).message).not.toMatch(/work-ref|session-1|session-2/)
    expect(mock2.sessionPrompt).not.toHaveBeenCalled()

    await instance2('work-ref', 'session-1')
    expect(mock2.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(mock2.usedSessionIds).toEqual(['session-1'])
  })

  it('resolves and persists accepted when onAccept fires before lost/malformed/refused RPC response or using cleanup failure', async () => {
    const mem = createMemoryStorage()
    const mock1 = createMockScoped(async ({ triggerAccept }) => {
      triggerAccept()
      throw new Error('RPC response lost after accept')
    })
    const instance1 = createWorkControlKickoff(loadIndexPromptAdapter(mock1.scoped), { storage: mem.storage })

    // Native onAccept is authoritative acceptance: resolves, persists accepted, and prevents duplicate retry.
    await expect(instance1('work-lost', 'session-lost')).resolves.toBeUndefined()
    expect(mock1.abandonedRequestIds).toEqual([])
    expect(JSON.parse(mem.data.get('dsh.superagent.workKickoff.work-lost')!)).toEqual({
      workId: 'work-lost',
      sessionId: 'session-lost',
      requestId: 'req-1',
      status: 'accepted',
    })

    // Same instance and reloaded instance both see accepted without replaying.
    await instance1('work-lost', 'session-lost')
    const mockReload = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const instanceReload = createWorkControlKickoff(loadIndexPromptAdapter(mockReload.scoped), { storage: mem.storage })
    await instanceReload('work-lost', 'session-lost')
    expect(mock1.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(mockReload.sessionPrompt).not.toHaveBeenCalled()

    // Malformed or refused RPC response after onAccept must also resolve (acceptance wins) without retry.
    const mockMalformed = createMockScoped(async ({ triggerAccept }) => {
      triggerAccept()
      return null as unknown as PromptRemoteResult
    })
    const instanceMalformed = createWorkControlKickoff(
      loadIndexPromptAdapter(mockMalformed.scoped),
      { storage: mem.storage },
    )
    await expect(instanceMalformed('work-malformed', 'session-malformed')).resolves.toBeUndefined()
    await instanceMalformed('work-malformed', 'session-malformed')
    expect(mockMalformed.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(JSON.parse(mem.data.get('dsh.superagent.workKickoff.work-malformed')!)).toEqual({
      workId: 'work-malformed',
      sessionId: 'session-malformed',
      requestId: 'req-1',
      status: 'accepted',
    })

    const mockRefusedAfterAccept = createMockScoped(async ({ triggerAccept }) => {
      triggerAccept()
      return { ok: false, error: { code: 'gateway/bad-request', message: 'late refusal after accept' } }
    })
    const instanceRefusedAfterAccept = createWorkControlKickoff(
      loadIndexPromptAdapter(mockRefusedAfterAccept.scoped),
      { storage: mem.storage },
    )
    await expect(instanceRefusedAfterAccept('work-late-refuse', 'session-late-refuse')).resolves.toBeUndefined()
    await instanceRefusedAfterAccept('work-late-refuse', 'session-late-refuse')
    expect(mockRefusedAfterAccept.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(JSON.parse(mem.data.get('dsh.superagent.workKickoff.work-late-refuse')!)).toEqual({
      workId: 'work-late-refuse',
      sessionId: 'session-late-refuse',
      requestId: 'req-1',
      status: 'accepted',
    })

    // using() cleanup failure after accepted receipt also resolves and preserves accepted without retry.
    const baseMock = createMockScoped(async () => ({ ok: true, value: { accepted: true } }))
    const cleanupFailingUsing = vi.fn(
      async (
        sessionId: string,
        options: { source: string },
        callback: (reference: MockSessionBinding) => Promise<unknown>,
      ) => {
        await baseMock.scoped.sessions.using(sessionId, options, callback)
        throw new Error('using cleanup failed')
      },
    )
    const instanceCleanup = createWorkControlKickoff(
      loadIndexPromptAdapter({ sessions: { using: cleanupFailingUsing } }),
      { storage: mem.storage },
    )
    await expect(instanceCleanup('work-cleanup', 'session-cleanup')).resolves.toBeUndefined()
    await instanceCleanup('work-cleanup', 'session-cleanup')
    expect(baseMock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(JSON.parse(mem.data.get('dsh.superagent.workKickoff.work-cleanup')!)).toEqual({
      workId: 'work-cleanup',
      sessionId: 'session-cleanup',
      requestId: 'req-1',
      status: 'accepted',
    })
  })
})

type WorkControlContextRemoteResult =
  | {
    ok: true
    value: {
      workId: string
      sessionId: string
      title: string
      workspaceRoot: string
      projectIds: string[]
      missingProjectIds: string[]
      primaryProjectId?: string
    }
  }
  | { ok: false; error: { message: string } }

type BindWorkControlRemoteResult =
  | { ok: true; value: { sessionId: string; workspaceId: string; title: string } }
  | { ok: false; error: { message: string } }

function extractIndexWorkControlOpenSource(): string {
  const sourceText = readFileSync(SUPERAGENT_CLIENT_INDEX, 'utf8')
  const sourceFile = ts.createSourceFile(
    SUPERAGENT_CLIENT_INDEX,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  )
  let openSnippet: string | undefined

  const visit = (node: ts.Node): void => {
    if (openSnippet) return
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'workControl'
      && node.initializer
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      const openProp = node.initializer.properties.find(
        prop =>
          (ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop))
          && propertyNameText(prop.name) === 'open',
      )
      if (openProp && ts.isPropertyAssignment(openProp)) {
        openSnippet = `const open = ${openProp.initializer.getText(sourceFile)};\nreturn open;`
        return
      }
      if (openProp && ts.isMethodDeclaration(openProp)) {
        openSnippet = `const workControl = { ${openProp.getText(sourceFile)} };\nreturn workControl.open;`
        return
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  if (!openSnippet) {
    throw new Error('Could not locate workControl.open in src/superagent/client/index.ts')
  }
  return openSnippet
}

function createWorkControlOpenHarness(options?: {
  archivedSessionIds?: readonly string[]
  contextResult?: WorkControlContextRemoteResult
  bindResult?: BindWorkControlRemoteResult
  promptImpl?: (ctx: PromptCallContext) => Promise<PromptRemoteResult>
  openImmersive?: () => boolean
  openConversation?: (sessionId: string) => void
}) {
  const mem = createMemoryStorage()
  const promptMock = createMockScoped(
    options?.promptImpl ?? (async () => ({ ok: true, value: { accepted: true } })),
  )
  const kickoffWorkControl = createWorkControlKickoff(
    loadIndexPromptAdapter(promptMock.scoped),
    { storage: mem.storage },
  )
  const workControlContext = vi.fn(
    async (workId: string): Promise<WorkControlContextRemoteResult> =>
      options?.contextResult ?? {
        ok: true,
        value: {
          workId,
          sessionId: `work-session-${workId}`,
          title: `Work ${workId}`,
          workspaceRoot: '/tmp/work-root',
          projectIds: ['proj-1'],
          missingProjectIds: [],
          primaryProjectId: 'proj-1',
        },
      },
  )
  const bindWorkControl = vi.fn(
    async (_workId: string, sessionId: string): Promise<BindWorkControlRemoteResult> =>
      options?.bindResult ?? {
        ok: true,
        value: {
          sessionId,
          workspaceId: 'ws-1',
          title: 'Work title',
        },
      },
  )
  const workspacesCreate = vi.fn(async () => ({ workspaceId: 'ws-dup' }))
  const sessionsCreate = vi.fn(async () => 'session-dup')
  const unarchiveSession = vi.fn(async () => undefined)
  const sessionsRefresh = vi.fn(async () => undefined)
  const openImmersive = options?.openImmersive ? vi.fn(options.openImmersive) : undefined
  const openConversation = vi.fn(options?.openConversation)
  const archived = new Set<string>(options?.archivedSessionIds ?? [])

  const scoped = {
    remote: {
      superagent: {
        workControlContext,
        bindWorkControl,
      },
    },
    get: vi.fn((key: string) => (key === 'workbench.mode.openProgress' ? openImmersive : undefined)),
  }
  const services = {
    workspaces: {
      create: workspacesCreate,
      unarchiveSession,
      sessionState: vi.fn(() => ({ archived, pinned: new Set<string>() })),
    },
    sessions: {
      create: sessionsCreate,
      refresh: sessionsRefresh,
    },
  }

  const tsSnippet = extractIndexWorkControlOpenSource()
  const transpiled = ts.transpileModule(tsSnippet, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  })
  const factory = new Function(
    'scoped',
    'services',
    'kickoffWorkControl',
    'openConversation',
    `let preferredProject = ''; let preferredWork = '';\n${transpiled.outputText}`,
  ) as (
    scopedArg: typeof scoped,
    servicesArg: typeof services,
    kickoffArg: typeof kickoffWorkControl,
    openConversationArg: typeof openConversation,
  ) => (workId: string, opts?: { kickoff?: boolean }) => Promise<{ sessionId: string }>

  return {
    open: factory(scoped, services, kickoffWorkControl, openConversation),
    workControlContext,
    bindWorkControl,
    workspacesCreate,
    sessionsCreate,
    unarchiveSession,
    sessionsRefresh,
    openImmersive,
    openConversation,
    promptMock,
  }
}

describe('workControl.open with actual index.ts implementation', () => {
  it('delegates session/workspace setup to host bindWorkControl without duplicate creates and never prompts on normal reopen', async () => {
    const harness = createWorkControlOpenHarness()

    await expect(harness.open('work-1')).resolves.toEqual({ sessionId: 'work-session-work-1' })
    expect(harness.workControlContext).toHaveBeenCalledExactlyOnceWith('work-1')
    expect(harness.bindWorkControl).toHaveBeenCalledExactlyOnceWith('work-1', 'work-session-work-1')
    expect(harness.workspacesCreate).not.toHaveBeenCalled()
    expect(harness.sessionsCreate).not.toHaveBeenCalled()
    expect(harness.unarchiveSession).not.toHaveBeenCalled()
    expect(harness.promptMock.using).not.toHaveBeenCalled()
    expect(harness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(harness.sessionsRefresh).toHaveBeenCalledTimes(1)
    expect(harness.openConversation).toHaveBeenCalledExactlyOnceWith('work-session-work-1')

    await expect(harness.open('work-1', { kickoff: true })).resolves.toEqual({
      sessionId: 'work-session-work-1',
    })
    expect(harness.promptMock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(harness.workspacesCreate).not.toHaveBeenCalled()
    expect(harness.sessionsCreate).not.toHaveBeenCalled()
  })

  it('rejects native archived session without silent unarchive, bind, kickoff, or reveal', async () => {
    const harness = createWorkControlOpenHarness({
      archivedSessionIds: ['work-session-work-arch'],
    })

    const err = await harness.open('work-arch', { kickoff: true }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain('已归档')
    expect(harness.unarchiveSession).not.toHaveBeenCalled()
    expect(harness.workspacesCreate).not.toHaveBeenCalled()
    expect(harness.sessionsCreate).not.toHaveBeenCalled()
    expect(harness.bindWorkControl).not.toHaveBeenCalled()
    expect(harness.promptMock.using).not.toHaveBeenCalled()
    expect(harness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(harness.openConversation).not.toHaveBeenCalled()
  })

  it('rejects context.workId mismatch with kickoffOutcome=unknown before bind, kickoff, or reveal', async () => {
    const harness = createWorkControlOpenHarness({
      contextResult: {
        ok: true,
        value: {
          workId: 'work-other',
          sessionId: 'work-session-work-other',
          title: 'Other Work',
          workspaceRoot: '/tmp/work-root',
          projectIds: ['proj-1'],
          missingProjectIds: [],
        },
      },
    })

    const err = await harness.open('work-1', { kickoff: true }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((err as Error).message).toContain('不匹配')
    expect(harness.bindWorkControl).not.toHaveBeenCalled()
    expect(harness.promptMock.using).not.toHaveBeenCalled()
    expect(harness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(harness.openConversation).not.toHaveBeenCalled()
  })

  it('rejects bound.sessionId mismatch with kickoffOutcome=unknown before kickoff or reveal', async () => {
    const harness = createWorkControlOpenHarness({
      bindResult: {
        ok: true,
        value: {
          sessionId: 'work-session-unexpected',
          workspaceId: 'ws-1',
          title: 'Unexpected',
        },
      },
    })

    const err = await harness.open('work-1', { kickoff: true }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { kickoffOutcome?: string }).kickoffOutcome).toBe('unknown')
    expect((err as Error).message).toContain('不匹配')
    expect(harness.bindWorkControl).toHaveBeenCalledExactlyOnceWith('work-1', 'work-session-work-1')
    expect(harness.promptMock.using).not.toHaveBeenCalled()
    expect(harness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(harness.openConversation).not.toHaveBeenCalled()
  })

  it('tags openImmersive reveal failure after accepted kickoff as kickoffOutcome=accepted without fallback or second kickoff', async () => {
    const immersiveErr = new Error('immersive panel mount failed')
    const harness = createWorkControlOpenHarness({
      openImmersive: () => { throw immersiveErr },
    })

    const err = await harness.open('work-nav-imm', { kickoff: true }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { kickoffOutcome?: string }).kickoffOutcome).toBe('accepted')
    expect((err as { cause?: unknown }).cause).toBe(immersiveErr)
    expect((err as Error).message).toContain('规划请求已受理')
    expect((err as Error).message).not.toMatch(/work-nav-imm|immersive panel mount failed/)
    expect(harness.promptMock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(harness.openImmersive).toHaveBeenCalledTimes(1)
    expect(harness.openConversation).not.toHaveBeenCalled()
  })

  it('tags openConversation reveal failure after accepted kickoff as kickoffOutcome=accepted without second kickoff', async () => {
    const convErr = new Error('conversation pane unavailable')
    const harness = createWorkControlOpenHarness({
      openConversation: () => { throw convErr },
    })

    const err = await harness.open('work-nav-conv', { kickoff: true }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { kickoffOutcome?: string }).kickoffOutcome).toBe('accepted')
    expect((err as { cause?: unknown }).cause).toBe(convErr)
    expect((err as Error).message).toContain('规划请求已受理')
    expect((err as Error).message).not.toMatch(/work-nav-conv|conversation pane unavailable/)
    expect(harness.promptMock.sessionPrompt).toHaveBeenCalledTimes(1)
    expect(harness.openConversation).toHaveBeenCalledExactlyOnceWith('work-session-work-nav-conv')
  })

  it('rethrows original navigation errors unchanged on normal reopen without kickoff', async () => {
    const immersiveErr = new Error('immersive reopen failed')
    const immersiveHarness = createWorkControlOpenHarness({
      openImmersive: () => { throw immersiveErr },
    })

    const err1 = await immersiveHarness.open('work-reopen-1').catch((e: unknown) => e)
    expect(err1).toBe(immersiveErr)
    expect((err1 as { kickoffOutcome?: string }).kickoffOutcome).toBeUndefined()
    expect(immersiveHarness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(immersiveHarness.openConversation).not.toHaveBeenCalled()

    const convErr = new Error('conversation reopen failed')
    const convHarness = createWorkControlOpenHarness({
      openConversation: () => { throw convErr },
    })

    const err2 = await convHarness.open('work-reopen-2').catch((e: unknown) => e)
    expect(err2).toBe(convErr)
    expect((err2 as { kickoffOutcome?: string }).kickoffOutcome).toBeUndefined()
    expect(convHarness.promptMock.sessionPrompt).not.toHaveBeenCalled()
    expect(convHarness.openConversation).toHaveBeenCalledExactlyOnceWith('work-session-work-reopen-2')
  })
})

it('reserves the Host request before sending and never dispatches a prior unknown outcome', async () => {
  const order: string[] = []
  const begin = createWorkControlKickoff(async (_session, _message, hooks) => {
    await hooks?.beforeSend?.('new')
    order.push('sent')
  }, {
    storage: createMemoryStorage().storage,
    record: async input => {
      order.push(input.status)
      return { ...input, requestId: 'previous', send: false }
    },
  })
  await expect(begin('work', 'session')).rejects.toMatchObject({ kickoffOutcome: 'unknown' })
  await expect(begin('work', 'session')).rejects.toMatchObject({ kickoffOutcome: 'unknown' })
  expect(order).toEqual(['unknown'])
})

it('persists the accepted request under its original Host reservation', async () => {
  const order: string[] = []
  const begin = createWorkControlKickoff(async (_session, _message, hooks) => {
    await hooks?.beforeSend?.('request')
    order.push('sent')
    hooks?.onAccept?.()
  }, {
    storage: createMemoryStorage().storage,
    record: async input => {
      order.push(input.status + '/' + input.requestId)
      return { ...input, send: input.status === 'unknown' }
    },
  })
  await begin('work', 'session')
  await begin('work', 'session')
  expect(order).toEqual(['unknown/request', 'sent', 'accepted/request'])
})
