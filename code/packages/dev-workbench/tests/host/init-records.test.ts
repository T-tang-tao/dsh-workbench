import { describe, expect, it } from 'vitest'
import { InitRecords, initRecordSchema } from '../../src/host/init-records.ts'
import type { InitRecord } from '../../src/host/init-records.ts'

function memoryStore() {
  const rows = new Map<string, InitRecord>()
  return {
    entries: () => rows.entries(),
    get: (key: string) => rows.get(key),
    put: async (key: string, value: InitRecord) => { rows.set(key, value) },
  }
}

const record = (attempt: number, state: InitRecord['state'], startedAt = '') => initRecordSchema.parse({
  recordId: `init-x:${attempt}`, initId: 'init-x', attempt,
  projectId: 'demo', projectName: 'Demo', projectRoot: '/w/demo', workspaceRoot: '/w',
  state, stage: 'publishing', startedAt, finishedAt: '', error: '', sessionId: '',
})

describe('init records', () => {
  it('keeps one record per attempt and caps at 200', async () => {
    const records = new InitRecords(memoryStore())
    for (let attempt = 1; attempt <= 205; attempt += 1) {
      await records.put(record(attempt, 'completed'))
    }
    expect(records.list().length).toBe(200)
  })

  it('overwrites the same attempt instead of duplicating it', async () => {
    const records = new InitRecords(memoryStore())
    await records.put(record(1, 'running'))
    await records.put(record(1, 'completed', '2026-01-01T00:00:00Z'))
    expect(records.list()).toHaveLength(1)
    expect(records.list()[0].state).toBe('completed')
  })

  it('does not present preliminary attempt zero as a live execution', async () => {
    const records = new InitRecords(memoryStore())
    await records.put(record(0, 'starting', '2026-01-01T00:00:00Z'))
    await records.put(record(1, 'completed', '2026-01-01T00:01:00Z'))
    expect(records.list().map(({ attempt, state }) => [attempt, state])).toEqual([[1, 'completed']])
  })

  it('marks stale running records interrupted on reconcile', async () => {
    const records = new InitRecords(memoryStore())
    await records.put(record(1, 'running', '2026-01-01T00:00:00Z'))
    await records.reconcile(async () => 'interrupted')
    expect(records.list()[0].state).toBe('interrupted')
  })
})
