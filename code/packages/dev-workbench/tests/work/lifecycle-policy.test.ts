import { describe, expect, it } from 'vitest'
import { workArchiveBlockers, workArchivable, workDeleteBlockers, workDeletable } from '../../src/shared/work-lifecycle.js'
import type { Run, Work } from '../../src/work/model.ts'

const run = (status: Run['status']): Run => ({ status } as Run)
const empty = {
  status: 'draft' as Work['status'],
  plans: [],
  steps: [],
  planDecisions: [],
  runs: [],
  artifacts: [],
  artifactDecisions: [],
  artifactPromotions: [],
}

describe('Work archive and delete policy', () => {
  it('allows archiving and deleting a draft with no execution evidence', () => {
    expect(workArchiveBlockers({ status: 'draft', runs: [] })).toEqual([])
    expect(workArchivable({ status: 'draft', runs: [] })).toBe(true)
    expect(workDeleteBlockers(empty)).toEqual([])
    expect(workDeletable(empty)).toBe(true)
  })

  it('blocks archiving an active Work or a Work with a live Run', () => {
    expect(workArchiveBlockers({ status: 'in_progress', runs: [] })[0]).toContain('取消或完成')
    expect(workArchiveBlockers({ status: 'waiting_human', runs: [] }).length).toBe(1)
    expect(workArchiveBlockers({ status: 'draft', runs: [run('running')] })[0]).toContain('正在运行')
    expect(workArchiveBlockers({ status: 'draft', runs: [run('queued'), run('starting')] })[0]).toContain('2 条')
    expect(workArchiveBlockers({ status: 'blocked', runs: [run('succeeded')] })).toEqual([])
  })

  it('fails closed for unknown Work or Run status', () => {
    expect(workArchiveBlockers({status: 'future_status' as never, runs: []})).not.toEqual([])
    expect(workDeleteBlockers({...empty, status:'future_status' as never})).not.toEqual([])
    expect(workArchiveBlockers({status:'draft',runs:[run('future_run' as never)]})).not.toEqual([])
  })

  it('blocks deleting active statuses and any execution evidence', () => {
    for (const status of ['in_progress', 'waiting_human', 'blocked'] as const) {
      expect(workDeleteBlockers({ ...empty, status })[0]).toContain('先取消')
    }
    expect(workDeleteBlockers({ ...empty, plans: [{} as Work['plans'][number]] })[0]).toContain('计划')
    expect(workDeleteBlockers({ ...empty, steps: [{} as Work['steps'][number]] })[0]).toContain('步骤')
    expect(workDeleteBlockers({ ...empty, runs: [run('succeeded')] })[0]).toContain('执行记录')
    expect(workDeleteBlockers({ ...empty, artifacts: [{} as Work['artifacts'][number]] })[0]).toContain('成果')
    expect(workDeleteBlockers({ ...empty, artifactDecisions: [{} as Work['artifactDecisions'][number]] })[0]).toContain('评审记录')
    expect(workDeleteBlockers({ ...empty, artifactPromotions: [{} as Work['artifactPromotions'][number]] })[0]).toContain('晋升记录')
  })
})
