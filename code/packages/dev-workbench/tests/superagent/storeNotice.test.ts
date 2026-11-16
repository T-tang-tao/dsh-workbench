import { afterEach, describe, expect, it, vi } from 'vitest'
import { SuperagentStore } from '../../src/superagent/client/store.ts'
import type { SuperagentApi } from '../../src/superagent/client/store.ts'

function store(): SuperagentStore {
  return new SuperagentStore({} as SuperagentApi)
}

afterEach(() => { vi.useRealTimers() })

describe('store notice', () => {
  it('publishes a notice and hides it after the timeout', () => {
    vi.useFakeTimers()
    const subject = store()
    let changes = 0
    subject.subscribe(() => { changes += 1 })

    subject.notify('已交给主控')
    expect(subject.snapshot().notice).toBe('已交给主控')
    expect(changes).toBe(1)

    vi.advanceTimersByTime(7000)
    expect(subject.snapshot().notice).toBeUndefined()
    expect(changes).toBe(2)
  })

  it('clears an earlier notice when a new one replaces it', () => {
    vi.useFakeTimers()
    const subject = store()

    subject.notify('第一条')
    subject.notify('第二条')
    expect(subject.snapshot().notice).toBe('第二条')

    vi.advanceTimersByTime(7000)
    expect(subject.snapshot().notice).toBeUndefined()
  })
})
