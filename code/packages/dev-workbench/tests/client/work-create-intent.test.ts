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
