import { describe, expect, it, vi } from 'vitest'
import { listWorkArtifactRows, listWorkRunRows, type WorkbenchRemote } from '../../src/client/api.js'

describe('Work Remote calls preserve optional-argument arity', () => {
  it('passes both optional Artifact filters when listing a Work', () => {
    const listWorkArtifacts = vi.fn().mockResolvedValue({})
    const api = { listWorkArtifacts } as unknown as WorkbenchRemote

    listWorkArtifactRows(api, 'work-1')

    expect(listWorkArtifacts).toHaveBeenCalledWith('work-1', undefined, undefined)
    expect(listWorkArtifacts.mock.calls[0]).toHaveLength(3)
  })

  it('passes the optional Step filter when listing Work Runs', () => {
    const listWorkRuns = vi.fn().mockResolvedValue({})
    const api = { listWorkRuns } as unknown as WorkbenchRemote

    listWorkRunRows(api, 'work-1')

    expect(listWorkRuns).toHaveBeenCalledWith('work-1', undefined)
    expect(listWorkRuns.mock.calls[0]).toHaveLength(2)
  })
})