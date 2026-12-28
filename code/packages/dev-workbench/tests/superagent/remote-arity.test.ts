import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import {
  createProjectService,
  type SuperagentProjectApi,
} from '../../src/superagent/client/project.ts'
import { SuperagentStore, type SuperagentApi } from '../../src/superagent/client/store.ts'
import type { BoardView, SuperagentWorkspaceView } from '../../src/superagent/shared/api.ts'

/**
 * 归属：Remote arity 校验。
 *
 * DSH 的生成式 Remote 方法按位置参数个数校验调用：声明里带 `?` 的可选参数也必须
 * 显式传齐（没有就是 `undefined`），少传会直接抛 `client api: ... expected N argument(s)`。
 * TypeScript 允许多传/少传可选尾部参数，因此这里用「调用实参数目」做回归护栏。
 * 先例见 `tests/client/work-remote-arity.test.ts`（listWorkArtifacts / listWorkRuns）。
 */

const ok = <T>(value: T): RemoteResult<T> => ({ ok: true, value } as RemoteResult<T>)

const workspace = (): SuperagentWorkspaceView => ({
  workspaceRoot: '/work',
  selectedProjectId: 'p1',
  projects: [{ id: 'p1', name: '项目一', root: '/work/p1' }],
} as unknown as SuperagentWorkspaceView)

const board = (projectId: string): BoardView => ({
  project: { id: projectId, name: projectId },
  tickets: [],
  tasks: [],
} as unknown as BoardView)

describe('SuperAgent Remote calls preserve optional-argument arity', () => {
  it('passes the optional summary slot when reading the board', async () => {
    const boardCall = vi.fn(async (projectId: string) => ok(board(projectId)))
    const api = {
      workspace: async () => ok(workspace()),
      board: boardCall,
      workflow: async () => ok({ tasks: [] }),
      projectPolicy: async () => ok({}),
    } as unknown as SuperagentApi
    const store = new SuperagentStore(api)
    await store.connect()
    await store.selectProject('p1')

    expect(boardCall).toHaveBeenCalledTimes(1)
    expect(boardCall.mock.calls[0]).toHaveLength(2)
    expect(boardCall.mock.calls[0]?.[0]).toBe('p1')
    expect(boardCall.mock.calls[0]?.[1]).toBeUndefined()
  })

  it('passes the optional ticket slot when reading the project workflow', async () => {
    const workflowCall = vi.fn(async (_projectId: string, _ticketId?: string) =>
      ok({ project:{id:_projectId},tasks: [] }))
    const api = {
      tickets: async () => ok([]),
      workflow: workflowCall,
    } as unknown as SuperagentProjectApi
    const service = createProjectService(api, {} as never, {} as never)

    await service.workflow('p1')

    expect(workflowCall).toHaveBeenCalledTimes(1)
    expect(workflowCall.mock.calls[0]).toHaveLength(2)
    expect(workflowCall.mock.calls[0]?.[0]).toBe('p1')
    expect(workflowCall.mock.calls[0]?.[1]).toBeUndefined()
  })
})
