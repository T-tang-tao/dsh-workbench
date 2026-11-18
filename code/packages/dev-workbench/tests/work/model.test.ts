import { describe, expect, it } from 'vitest'
import { assertWorkTransition, canTransitionWork } from '../../src/work/model.ts'

describe('Work state rules', () => {
  it('allows the documented forward and recovery transitions', () => {
    expect(canTransitionWork('draft', 'ready')).toBe(true)
    expect(canTransitionWork('in_progress', 'waiting_human')).toBe(true)
    expect(canTransitionWork('blocked', 'in_progress')).toBe(true)
    expect(canTransitionWork('failed', 'ready')).toBe(true)
    expect(canTransitionWork('completed', 'ready')).toBe(false)
  })

  it('requires the Plan/Step/Decision completion gate before completed', () => {
    expect(canTransitionWork('in_progress', 'completed')).toBe(false)
    expect(canTransitionWork('in_progress', 'completed', true)).toBe(true)
    expect(() => assertWorkTransition('in_progress', 'completed')).toThrow('Invalid Work state transition')
  })

  it('rejects transitions not in the Work state machine', () => {
    expect(() => assertWorkTransition('draft', 'in_progress')).toThrow('Invalid Work state transition')
    expect(() => assertWorkTransition('canceled', 'ready')).toThrow('Invalid Work state transition')
  })
})
