import { describe, expect, it, vi } from 'vitest'
import { createWorkControlKickoff } from '../../src/superagent/client/workControlKickoff.js'

describe('work control kickoff', () => {
  it('queues the existing Work once, including concurrent retries', async () => {
    const send = vi.fn(async (_sessionId: string, _text: string) => undefined)
    const begin = createWorkControlKickoff(send)
    await Promise.all([begin('work-1', 'session-1'), begin('work-1', 'session-1')])
    await begin('work-1', 'session-1')
    expect(send).toHaveBeenCalledExactlyOnceWith('session-1', expect.stringContaining('work-1'))
    expect(send.mock.calls[0][1]).toContain('不得新建 Work')
  })

  it('reports queue failure and can retry the same Work', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('queue offline')).mockResolvedValueOnce(undefined)
    const begin = createWorkControlKickoff(send)
    await expect(begin('work-1', 'session-1')).rejects.toThrow('queue offline')
    await begin('work-1', 'session-1')
    expect(send).toHaveBeenCalledTimes(2)
  })
})
