import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import { Superagent } from '../../src/superagent/host/index.ts'
import { withCallerSession } from '../../src/superagent/host/call-session.ts'

type Principal = { kind: string; sessionId?: string }
const operations = [
  ['setProjectPolicy', (host: Superagent) => host.setProjectPolicy('P', {}, 0)],
  ['projectAutonomy', (host: Superagent) => host.projectAutonomy('P')],
  ['projectPolicy', (host: Superagent) => host.projectPolicy('P')],
  ['promptVersions', (host: Superagent) => host.promptVersions()],
] as const

function fixture(principal?: Principal) {
  const calls: string[] = []
  const service = Object.fromEntries(operations.map(([name]) => [name, () => { calls.push(name); return {} }]))
  const host = Object.assign(Object.create(Superagent.prototype), {
    initialization: Promise.resolve(), service,
    ctx: principal ? { invocation: { peer: { principal } } } : {},
  }) as Superagent
  return { host, service, calls }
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
})
