import { describe, expect, it, vi } from 'vitest'
import { controlBoardScope, workProjectForSession } from '../../src/superagent/client/controlBoardScope.js'

const id = 'a55934a2-2275-4379-bcc6-ea73c73f5cd4'
const sessionId = `sa-work-${id}`
describe('controller board scope', () => {
  it('routes project and work controllers to different boards, never ordinary chat', () => {
    expect(controlBoardScope('sa-orchestrator-project')).toEqual({ kind: 'project' })
    expect(controlBoardScope(sessionId)).toEqual({ kind: 'work', workId: id })
    expect(controlBoardScope('regular-chat')).toBeUndefined()
    expect(controlBoardScope('sa-work-not-a-work-id')).toBeUndefined()
  })
  it('routes only to a verified Work project, never another default project', async () => {
    const bound = { workId: id, sessionId, primaryProjectId: 'qa-1211', projectIds: ['qa-1211'] }
    const read = vi.fn(async (_workId: string) => bound)
    await expect(workProjectForSession(read, sessionId)).resolves.toBe('qa-1211')
    expect(read).toHaveBeenCalledExactlyOnceWith(id)
    await expect(workProjectForSession(async () => ({ ...bound, sessionId: 'other' }), sessionId)).resolves.toBeUndefined()
    await expect(workProjectForSession(async () => ({ ...bound, projectIds: ['other'] }), sessionId)).resolves.toBeUndefined()
    await expect(workProjectForSession(read, 'plain-chat')).resolves.toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
  })
})