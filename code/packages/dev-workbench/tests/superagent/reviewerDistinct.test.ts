import { describe, expect, it } from 'vitest'
import {
  modelsAreDistinct,
  normalizeModelId,
  resolveExecutionModelId,
} from '../../src/superagent/host/model-distinct.ts'
import type { AssignmentRecord, SessionRecord } from '../../src/superagent/host/schema.ts'

const makeAssignment = (over: Partial<AssignmentRecord> = {}): AssignmentRecord => ({
  assignmentId: 'asg-1',
  ticketId: 'SA-301',
  agentId: 'agent-developer',
  stage: 'development',
  stepId: 'step-dev',
  role: 'execute',
  instruction: 'build',
  expectedOutput: 'code',
  status: 'ENDED',
  endReason: 'COMPLETED',
  sessionIds: ['s1'],
  currentSessionId: 's1',
  attempt: 1,
  createdAt: '2026-12-31T00:01:00.000Z',
  ...over,
})

const makeSession = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  sessionId: 's1',
  assignmentId: 'asg-1',
  ticketId: 'SA-301',
  agentId: 'agent-developer',
  preset: 'development-engineer',
  status: 'SUCCEEDED',
  startedAt: '2026-12-31T00:01:00.000Z',
  ...over,
})

describe('normalizeModelId', () => {
  it('normalizes provider/model objects and ignores reasoningEffort', () => {
    expect(normalizeModelId({ provider: ' DeepSeek ', model: 'DeepSeek-Reasoner', reasoningEffort: 'low' }))
      .toBe('deepseek/deepseek-reasoner')
    expect(normalizeModelId({ provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' }))
      .toBe('deepseek/deepseek-reasoner')
    expect(normalizeModelId({ model: '  GPT-5.2  ' })).toBe('gpt-5.2')
    expect(normalizeModelId('  Anthropic/Claude-Opus-4  ')).toBe('anthropic/claude-opus-4')
    expect(normalizeModelId('   ')).toBeUndefined()
    expect(normalizeModelId({ provider: 'deepseek', model: '  ' })).toBeUndefined()
    expect(normalizeModelId(null)).toBeUndefined()
    expect(normalizeModelId(undefined)).toBeUndefined()
  })
})

describe('modelsAreDistinct', () => {
  it('detects distinct, same (case/whitespace insensitive), and unknown pairs', () => {
    expect(modelsAreDistinct('deepseek/deepseek-reasoner', 'anthropic/claude-opus-4')).toEqual({
      status: 'distinct',
      executor: 'deepseek/deepseek-reasoner',
      reviewer: 'anthropic/claude-opus-4',
    })
    expect(modelsAreDistinct('DeepSeek/DeepSeek-Reasoner', ' deepseek/deepseek-reasoner ')).toEqual({
      status: 'same',
      executor: 'deepseek/deepseek-reasoner',
      reviewer: 'deepseek/deepseek-reasoner',
    })
    expect(modelsAreDistinct(undefined, 'anthropic/claude-opus-4')).toEqual({
      status: 'unknown',
      executor: undefined,
      reviewer: 'anthropic/claude-opus-4',
    })
    expect(modelsAreDistinct('deepseek/r1', undefined)).toEqual({
      status: 'unknown',
      executor: 'deepseek/r1',
      reviewer: undefined,
    })
  })
})

describe('resolveExecutionModelId', () => {
  it('picks the latest non-review execution session model in the same stage and ignores review sessions', () => {
    const assignments = [
      makeAssignment({ assignmentId: 'asg-1', stage: 'development', role: 'execute', attempt: 1, sessionIds: ['s1'], currentSessionId: 's1' }),
      makeAssignment({ assignmentId: 'asg-2', stage: 'development', role: 'execute', attempt: 2, sessionIds: ['s2'], currentSessionId: 's2' }),
      makeAssignment({ assignmentId: 'asg-rev', stage: 'development', role: 'review', attempt: 3, sessionIds: ['s-rev'], currentSessionId: 's-rev', agentId: 'agent-code-reviewer' }),
    ]
    const sessions = [
      makeSession({ sessionId: 's1', assignmentId: 'asg-1', modelId: 'openai/gpt-4o' }),
      makeSession({ sessionId: 's2', assignmentId: 'asg-2', modelId: 'deepseek/deepseek-reasoner' }),
      makeSession({ sessionId: 's-rev', assignmentId: 'asg-rev', agentId: 'agent-code-reviewer', modelId: 'anthropic/claude-opus-4' }),
    ]
    expect(resolveExecutionModelId({ stage: 'development' }, assignments, sessions, 'code'))
      .toBe('deepseek/deepseek-reasoner')
  })

  it('falls back to the latest prior execution stage for integration review when delivery has no execute model', () => {
    const assignments = [
      makeAssignment({ assignmentId: 'asg-dev', stage: 'development', role: 'execute', attempt: 1, sessionIds: ['s-dev'], currentSessionId: 's-dev' }),
      makeAssignment({ assignmentId: 'asg-int', stage: 'delivery', role: 'review', attempt: 2, sessionIds: ['s-int'], currentSessionId: 's-int', agentId: 'agent-code-reviewer' }),
    ]
    const sessions = [
      makeSession({ sessionId: 's-dev', assignmentId: 'asg-dev', modelId: 'deepseek/deepseek-reasoner' }),
      makeSession({ sessionId: 's-int', assignmentId: 'asg-int', agentId: 'agent-code-reviewer', modelId: 'anthropic/claude-opus-4' }),
    ]
    expect(resolveExecutionModelId({ stage: 'delivery' }, assignments, sessions, 'integration'))
      .toBe('deepseek/deepseek-reasoner')
  })
})
