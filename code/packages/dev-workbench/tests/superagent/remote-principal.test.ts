import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import { Superagent } from '../../src/superagent/host/index.ts'
import { withCallerSession } from '../../src/superagent/host/call-session.ts'

type Principal = { kind?: string; sessionId?: string }
const decisionInput = {
  ticketId: 'T-1',
  requestId: 'req-1',
  expectedRevision: 1,
  contextHash: 'hash-1',
  decision: 'PASS' as const,
  note: 'looks good',
}
const operations = [
  ['setProjectPolicy', (host: Superagent) => host.setProjectPolicy('P', {}, 0)],
  ['projectAutonomy', (host: Superagent) => host.projectAutonomy('P')],
  ['projectPolicy', (host: Superagent) => host.projectPolicy('P')],
  ['promptVersions', (host: Superagent) => host.promptVersions()],
] as const
const retryStopInput = {projectId:'P',ticketId:'T-1',assignmentId:'A',sessionId:'S'}
const ownerOperations = [
  ['retryStop', (host: Superagent) => host.retryStop(retryStopInput), [retryStopInput, expect.any(Function)]],
  ['decideApprovalV2', (host: Superagent) => host.decideApprovalV2('T-1', 'A', true, 'once', 'req'), ['T-1', 'A', true, 'once', 'req']],
  ['grantMandate', (host: Superagent) => host.grantMandate('T-1', 'bash', 'once', 'fake'), ['T-1', 'bash', 'once', 'owner']],
  ['ticketDecisionContext', (host: Superagent) => host.ticketDecisionContext('T-1'), ['T-1']],
  ['decideTicketV2', (host: Superagent) => host.decideTicketV2(decisionInput), [decisionInput]],
] as const

function fixture(principal?: Principal) {
  const calls: string[] = []
  const argsByCall: Record<string, unknown[][]> = {}
  const record = (name: string) => (...args: unknown[]) => {
    calls.push(name)
    ;(argsByCall[name] ??= []).push(args)
    if (name === 'retryStop') (args[1] as () => void)()
    return {}
  }
  const service = Object.fromEntries([
    ...operations.map(([name]) => [name, record(name)]),
    ...ownerOperations.map(([name]) => [name, record(name)]),
    ['decideTicket', record('decideTicket')],
  ])
  const host = Object.assign(Object.create(Superagent.prototype), {
    initialization: Promise.resolve(), service,
    ctx: principal ? { invocation: { peer: { principal } } } : {},
  }) as Superagent
  return { host, service, calls, argsByCall }
}

describe('SuperAgent Remote principal boundary', () => {
  for (const [name, invoke] of operations) {
    it.each(['sa-worker', '', undefined])(`rejects an agent principal before ${name}, even without a usable session ID (%s)`, async sessionId => {
      const { host, calls } = fixture({ kind: 'agent', ...(sessionId === undefined ? {} : { sessionId }) })
      await expect(invoke(host)).rejects.toThrow(/Host Remote/)
      expect(calls).toEqual([])
    })

    it.each(['different-agent', undefined])(`does not let ALS replace an agent principal before ${name} (%s)`, async caller => {
      const { host, calls } = fixture({ kind: 'agent', sessionId: 'remote-agent' })
      await expect(withCallerSession(caller, () => invoke(host))).rejects.toThrow(/remote-agent/)
      expect(calls).toEqual([])
    })

    it(`keeps the human UI and trusted internal paths for ${name}`, async () => {
      for (const principal of [{ kind: 'owner' }, undefined]) {
        const { host, calls } = fixture(principal)
        await invoke(host)
        expect(calls).toEqual([name])
      }
    })

    it(`keeps existing ALS Agent denial for ${name}`, async () => {
      const { host, calls } = fixture()
      await expect(withCallerSession('unregistered-agent', () => invoke(host))).rejects.toThrow(/Host Remote/)
      expect(calls).toEqual([])
    })
  }

  it('receives and rejects an agent principal through the real Typert dispatcher and Cordis binding', async () => {
    const ctx = new Context()
    // Construct only the protocol base: no real Runtime, storage, sessions or policy writes.
    const host = Reflect.construct(TypertRemoteService, [ctx, 'superagent', { namespace: 'superagent' }], Superagent) as Superagent
    const { service, calls } = fixture()
    Object.assign(host, { initialization: Promise.resolve(), service })
    // Supply the descriptor normally emitted by Typert; dispatch and receiver rebinding are real.
    const descriptor = {
      id: 'audit:projectPolicy', service: 'superagent', namespace: 'superagent', method: 'projectPolicy',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'projectId', wire: 'projectId', source: 'json', codec: { mode: 'src-json' } }],
      result: { mode: 'src-json' },
    }
    ctx.provide('typert', {
      local: { get: (endpoint: string) => endpoint === 'superagent/projectPolicy' ? descriptor : undefined, hasSeen: () => false },
      lookups: { definitions: () => [] },
      resources: { entries: () => [] },
    })
    // Deliberately allow the upstream gate to exercise this service's own boundary.
    ctx.provide('remoteAccess', { decide: () => ({ kind: 'allow' }) })
    const gateway = Object.assign(Object.create(TypertGatewayService.prototype), { ctx }) as TypertGatewayService
    const request = {
      namespace: 'superagent', method: 'projectPolicy', args: { projectId: 'P' },
      peer: { id: 'audit-peer', principal: { kind: 'agent', sessionId: 'audit-agent' },
        signal: new AbortController().signal, interactions: 'none', dispose: async () => {} },
    }
    await expect(gateway.invoke(request as never)).rejects.toThrow(/Host Remote/)
    expect(calls).toEqual([])
    await gateway.invoke({ ...request, peer: { ...request.peer, principal: { kind: 'owner' } } } as never)
    expect(calls).toEqual(['projectPolicy'])
  })

  for (const [name, invoke, expectedArgs] of ownerOperations) {
    it(`allows explicit owner principal for ${name}`, async () => {
      const { host, calls, argsByCall } = fixture({ kind: 'owner' })
      await invoke(host)
      expect(calls).toEqual([name])
      expect(argsByCall[name]).toEqual([expectedArgs])
    })

    it.each(['sa-worker', '', undefined])(`rejects an agent principal before owner-only ${name} (%s)`, async sessionId => {
      const { host, calls } = fixture({ kind: 'agent', ...(sessionId === undefined ? {} : { sessionId }) })
      await expect(invoke(host)).rejects.toThrow(/Host Remote/)
      expect(calls).toEqual([])
    })

    it.each([undefined, {}, { kind: '' }, { kind: 'unknown' }, { kind: 'guest' }] as (Principal | undefined)[])(
      `rejects absent, empty, or unknown principal before owner-only ${name} (%j)`,
      async principal => {
        const { host, calls } = fixture(principal)
        await expect(invoke(host)).rejects.toThrow(/owner principal/)
        expect(calls).toEqual([])
      },
    )

    it(`keeps existing ALS agent guard even with owner principal for ${name}`, async () => {
      const { host, calls } = fixture({ kind: 'owner' })
      await expect(withCallerSession('unregistered-agent', () => invoke(host))).rejects.toThrow(/Host Remote/)
      expect(calls).toEqual([])
    })
  }

  it.each([{ kind: 'owner' }, undefined, {}, { kind: 'unknown' }, { kind: 'agent', sessionId: 'sa-worker' }] as (Principal | undefined)[])(
    'retires legacy decideTicket Remote with an upgrade/refresh error and never invokes service (%j)',
    async principal => {
      const { host, calls } = fixture(principal)
      await expect(host.decideTicket('T-1', 'PASS', 'legacy')).rejects.toThrow(/decideTicketV2|刷新|升级/)
      expect(calls).toEqual([])
    },
  )

  it('enforces owner principal and legacy retirement through the real Typert dispatcher', async () => {
    const ctx = new Context()
    const host = Reflect.construct(TypertRemoteService, [ctx, 'superagent', { namespace: 'superagent' }], Superagent) as Superagent
    const { service, calls, argsByCall } = fixture()
    Object.assign(host, { initialization: Promise.resolve(), service })
    const descriptors: Record<string, unknown> = {
      'superagent/ticketDecisionContext': {
        id: 'owner:ticketDecisionContext', service: 'superagent', namespace: 'superagent', method: 'ticketDecisionContext',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'ticketId', wire: 'ticketId', source: 'json', codec: { mode: 'src-json' } }],
        result: { mode: 'src-json' },
      },
      'superagent/retryStop': {
        id: 'owner:retryStop', service: 'superagent', namespace: 'superagent', method: 'retryStop',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'input', wire: 'input', source: 'json', codec: { mode: 'src-json' } }],
        result: { mode: 'src-json' },
      },
      'superagent/decideTicketV2': {
        id: 'owner:decideTicketV2', service: 'superagent', namespace: 'superagent', method: 'decideTicketV2',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'input', wire: 'input', source: 'json', codec: { mode: 'src-json' } }],
        result: { mode: 'src-json' },
      },
      'superagent/decideTicket': {
        id: 'legacy:decideTicket', service: 'superagent', namespace: 'superagent', method: 'decideTicket',
        invocation: { kind: 'direct' },
        parameters: [
          { name: 'ticketId', wire: 'ticketId', source: 'json', codec: { mode: 'src-json' } },
          { name: 'decision', wire: 'decision', source: 'json', codec: { mode: 'src-json' } },
          { name: 'note', wire: 'note', source: 'json', codec: { mode: 'src-json' } },
        ],
        result: { mode: 'src-json' },
      },
    }
    ctx.provide('typert', {
      local: { get: (endpoint: string) => descriptors[endpoint], hasSeen: () => false },
      lookups: { definitions: () => [] },
      resources: { entries: () => [] },
    })
    ctx.provide('remoteAccess', { decide: () => ({ kind: 'allow' }) })
    const gateway = Object.assign(Object.create(TypertGatewayService.prototype), { ctx }) as TypertGatewayService
    const peerOf = (principal?: Principal) => ({
      id: 'owner-boundary-peer',
      ...(principal === undefined ? {} : { principal }),
      signal: new AbortController().signal,
      interactions: 'none',
      dispose: async () => {},
    })

    for (const [method, args, expectedArgs] of [
      ['ticketDecisionContext', { ticketId: 'T-1' }, ['T-1']],
      ['decideTicketV2', { input: decisionInput }, [decisionInput]],
      ['retryStop', { input: retryStopInput }, [retryStopInput, expect.any(Function)]],
    ] as const) {
      for (const principal of [
        { kind: 'agent', sessionId: 'audit-agent' },
        undefined,
        {},
        { kind: '' },
        { kind: 'unknown' },
      ] as (Principal | undefined)[]) {
        await expect(gateway.invoke({
          namespace: 'superagent', method, args, peer: peerOf(principal),
        } as never)).rejects.toThrow(
          principal === undefined
            ? /Cannot read properties of undefined \(reading '?kind'?\)/
            : /Host Remote/,
        )
        expect(calls).toEqual([])
      }
      await expect(withCallerSession('unregistered-agent', () => gateway.invoke({
        namespace: 'superagent', method, args, peer: peerOf({ kind: 'owner' }),
      } as never))).rejects.toThrow(/Host Remote/)
      expect(calls).toEqual([])

      await gateway.invoke({
        namespace: 'superagent', method, args, peer: peerOf({ kind: 'owner' }),
      } as never)
      expect(calls).toEqual([method])
      expect(argsByCall[method]).toEqual([expectedArgs])
      calls.length = 0
    }

    await expect(gateway.invoke({
      namespace: 'superagent',
      method: 'decideTicket',
      args: { ticketId: 'T-1', decision: 'PASS', note: 'legacy' },
      peer: peerOf({ kind: 'owner' }),
    } as never)).rejects.toThrow(/decideTicketV2|刷新|升级/)
    expect(calls).toEqual([])
  })
})
