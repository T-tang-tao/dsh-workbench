import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { withCallerSession, withRemoteCaller } from '../../src/host/call-session.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord } from '../../src/work/model.ts'

interface HostFixture { service: TestWorkbench; records: Map<string, WorkRecord> }

function host(): HostFixture {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => { records.delete(id) },
  }
  const service = Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: new WorkService(repository),
  }) as TestWorkbench
  return { service, records }
}

/**
 * 用真实的 `ctx.invocation` 形状发起一次调用：principal 由 Host 建立 Peer 时固定，
 * 这里只构造协议层会给出的那段数据，业务方法读到的仍是生产代码里同一个 `this.ctx.invocation`。
 */
async function asRemote<T>(
  fixture: HostFixture,
  principal: { kind: string; sessionId?: string },
  run: () => Promise<T>,
): Promise<T> {
  const target = fixture.service as unknown as { ctx?: unknown }
  const previous = target.ctx
  const invocation = {
    request: { namespace: 'dev-workbench', method: 'test', args: {} },
    service: 'testWorkbench',
    peer: {
      id: `peer-${principal.sessionId ?? 'owner'}`,
      principal,
      signal: new AbortController().signal,
      interactions: 'none' as const,
      dispose: async () => undefined,
    },
    signal: new AbortController().signal,
    uplink: async function* () { /* 无上行帧 */ },
  }
  target.ctx = { invocation }
  try {
    return await run()
  } finally {
    target.ctx = previous
  }
}

const createInput = (key: string) => ({ idempotencyKey: key, title: '远程边界', goal: '验证 Agent 不得直调 Remote' })

describe('Workbench Remote 调用边界', () => {
  it('rejects an Agent principal calling a Work Remote directly, without persisting anything', async () => {
    const fixture = host()
    await asRemote(fixture, { kind: 'agent', sessionId: 'sa-agent-1' }, async () => {
      await expect(fixture.service.getWork('missing')).rejects.toThrow(/不得直接调用 Work Remote getWork/)
      await expect(fixture.service.createWork(createInput('remote-boundary-01')))
        .rejects.toThrow(/不得直接调用 Work Remote createWork/)
    })
    expect(fixture.records.size).toBe(0)
    expect(await fixture.service.listWorks({})).toEqual([])
  })

  it('rejects an Agent principal on Remotes that are only excluded from the tool catalogue', async () => {
    const fixture = host()
    const request = { projectId: 'project-alpha' } as never
    await asRemote(fixture, { kind: 'agent', sessionId: 'sa-agent-3' }, async () => {
      // projectContext 不在 Agent 工具目录里，但工具目录不是鉴权：Remote 层同样要拒绝。
      await expect(fixture.service.projectContext(request, new AbortController().signal))
        .rejects.toThrow(/不得直接调用 Work Remote projectContext/)
      await expect(fixture.service.listWorkRunsPage({ workId: 'missing' } as never))
        .rejects.toThrow(/不得直接调用 Work Remote listWorkRunsPage/)
    })
  })

  it('keeps the registered tool bridge working for the same session', async () => {
    const fixture = host()
    // 工具桥没有 invocation（进程内调用），靠调用栈上的会话与桥标记放行；
    // createdBy 的可信来源由 createWork 授权修复单独覆盖。
    const created = await withCallerSession('sa-agent-1', () => fixture.service.createWork(createInput('remote-boundary-02')))
    expect(created.work.workId).toBeTruthy()
    expect(await fixture.service.getWork(created.work.workId)).not.toBeNull()
  })

  it('keeps the human UI path working for the owner principal', async () => {
    const fixture = host()
    const created = await asRemote(fixture, { kind: 'owner' }, () => fixture.service.createWork(createInput('remote-boundary-03')))
    expect(created.work.createdBy).toBe('user')
    expect(fixture.records.size).toBe(1)
  })

  it('still rejects an in-process session without the tool bridge marker', async () => {
    const fixture = host()
    await expect(withRemoteCaller('sa-agent-2', () => fixture.service.createWork(createInput('remote-boundary-04'))))
      .rejects.toThrow(/不得直接调用 Work Remote createWork/)
    expect(fixture.records.size).toBe(0)
  })

  it('does not treat a host-internal call as an agent call', async () => {
    const fixture = host()
    const created = await fixture.service.createWork(createInput('remote-boundary-05'))
    expect(created.work.createdBy).toBe('user')
  })
})

it('keeps composition configuration human-only at both Remote and tool bridge boundaries', async () => {
  const fixture = host()
  const input = { workspaceRoot: '/workspace', projectId: 'demo' }
  const write = { ...input, expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds: ['testing'] }
  await asRemote(fixture, { kind: 'agent', sessionId: 'sa-agent-3' }, async () => {
    await expect(fixture.service.getScenarioComposition(input)).rejects.toThrow(/不得直接调用 Work Remote getScenarioComposition/)
    await expect(fixture.service.saveScenarioComposition(write)).rejects.toThrow(/不得直接调用 Work Remote saveScenarioComposition/)
  })
  await expect(withCallerSession('sa-agent-3', () => fixture.service.saveScenarioComposition(write))).rejects.toThrow(/human/i)
})
