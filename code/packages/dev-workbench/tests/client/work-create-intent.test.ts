import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WorkCreateIntent, workCreateSignature } from '../../src/client/work-create-intent.ts'

function sequence(prefix = 'key'): () => string {
  let index = 0
  return () => `${prefix}-${++index}`
}

describe('WorkCreateIntent', () => {
  it('reuses the same key when the same payload is retried', () => {
    const intent = new WorkCreateIntent(sequence())
    const payload = { title: '重构订单服务', goal: '拆分下单与支付', priority: 'normal' }
    const first = intent.keyFor(payload)
    const retried = intent.keyFor({ ...payload })
    expect(retried).toBe(first)
    expect(intent.key).toBe(first)
  })

  it('issues a new key after the user edits the payload', () => {
    const intent = new WorkCreateIntent(sequence())
    const first = intent.keyFor({ title: 'A', goal: 'B', priority: 'normal' })
    const second = intent.keyFor({ title: 'A', goal: 'B', priority: 'high' })
    const third = intent.keyFor({ title: 'A2', goal: 'B', priority: 'high' })
    expect(new Set([first, second, third]).size).toBe(3)
  })

  it('treats whitespace-only edits as the same intent', () => {
    const intent = new WorkCreateIntent(sequence())
    const first = intent.keyFor({ title: ' A ', goal: 'B', description: ' C ', priority: 'normal' })
    const second = intent.keyFor({ title: 'A', goal: ' B', description: 'C', priority: 'normal' })
    expect(second).toBe(first)
    expect(workCreateSignature({ title: 'A', goal: 'B', priority: 'normal' }))
      .toBe(workCreateSignature({ title: ' A ', goal: 'B ', priority: 'normal' }))
  })

  it('never reuses the previous key after a successful creation', () => {
    const intent = new WorkCreateIntent(sequence())
    const payload = { title: 'A', goal: 'B', priority: 'normal' }
    const first = intent.keyFor(payload)
    intent.clear()
    expect(intent.key).toBe('')
    const next = intent.keyFor(payload)
    expect(next).not.toBe(first)
  })
})

describe('WorkCenter 创建路径', () => {
  const source = readFileSync(new URL('../../src/client/WorkCenter.tsx', import.meta.url), 'utf8')

  it('binds the idempotency key to the request payload instead of generating one per submit', () => {
    expect(source).toContain('createIntent.current!.keyFor(payload)')
    expect(source).not.toMatch(/idempotencyKey: idempotencyKey\(\)/)
  })

  it('clears the request identity after a confirmed creation', () => {
    expect(source).toContain('createIntent.current!.clear()')
  })
})

describe('场景创建跨刷新重试', () => {
  const payload = { title: '需求：Synthetic private title', goal: 'Synthetic private goal', description: 'Synthetic private description', priority: 'normal' }
  const scope = JSON.stringify(['workspace-A', 'project-A', 'requirements', 1])
  function memory() {
    const values = new Map<string, string>()
    return { values, getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) } }
  }
  type Store = ReturnType<typeof memory>
  type Receipt = { key: string; confirm: () => void }
  async function prepare(intent: WorkCreateIntent, input = payload, identity = scope, storage: Store): Promise<Receipt> {
    return intent.prepareReloadable(input, identity, storage)
  }

  it('reuses the uncertain creation key after client reconstruction', async () => {
    const storage = memory()
    const first = await prepare(new WorkCreateIntent(sequence('first-key')), payload, scope, storage)
    // The Host may already have committed, but its response was lost; no confirmation.
    const afterReload = await prepare(new WorkCreateIntent(sequence('reload-key')), payload, scope, storage)
    expect(afterReload.key).toBe(first.key)
    expect([...storage.values.entries()].flat().join(' ')).not.toContain('Synthetic private')
  })

  it('separates project, scenario version and different goal from an unresolved request', async () => {
    const storage = memory()
    const intent = new WorkCreateIntent(sequence('scope-key'))
    const first = await prepare(intent, payload, scope, storage)
    const project = await prepare(intent, payload, JSON.stringify(['workspace-A', 'project-B', 'requirements', 1]), storage)
    const version = await prepare(intent, payload, JSON.stringify(['workspace-A', 'project-A', 'requirements', 2]), storage)
    const otherGoal = await prepare(intent, { ...payload, goal: 'different goal' }, scope, storage)
    expect(new Set([first.key, project.key, version.key, otherGoal.key]).size).toBe(4)
    const reloaded = await prepare(new WorkCreateIntent(sequence('new-key')), payload, scope, storage)
    expect(reloaded.key).toBe(first.key)
  })

  it('clears only the exact successful receipt, not another pending intent', async () => {
    const storage = memory()
    const intent = new WorkCreateIntent(sequence('receipt-key'))
    const first = await prepare(intent, payload, scope, storage)
    const other = await prepare(intent, { ...payload, goal: 'other pending goal' }, scope, storage)
    first.confirm()
    const afterConfirmation = await prepare(new WorkCreateIntent(sequence('confirmed-key')), payload, scope, storage)
    const stillPending = await prepare(new WorkCreateIntent(sequence('other-key')), { ...payload, goal: 'other pending goal' }, scope, storage)
    expect(afterConfirmation.key).not.toBe(first.key)
    expect(stillPending.key).toBe(other.key)
  })

  it('preserves in-memory retry when browser session storage is unavailable', async () => {
    const storage = memory()
    storage.setItem = () => { throw new Error('storage blocked') }
    const intent = new WorkCreateIntent(sequence('fallback-key'))
    const first = await prepare(intent, payload, scope, storage)
    const retry = await prepare(intent, payload, scope, storage)
    expect(retry.key).toBe(first.key)
  })
})
