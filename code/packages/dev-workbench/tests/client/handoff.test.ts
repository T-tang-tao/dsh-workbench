import { describe, expect, it } from 'vitest'
import { dispatchHandoff, type AgentContext, type AgentServices, type HandoffRequest } from '../../src/client/agent.js'

function context(patch: Partial<AgentContext> = {}): AgentContext {
  return {
    workspaceRoot: 'F:/work',
    projectId: 'demo',
    projectPath: 'F:/work/demo',
    env: '',
    objective: '为示例项目设计测试用例',
    expected: ['功能用例'],
    handoffMode: 'task',
    ...patch,
  }
}

function services(received: HandoffRequest[]): AgentServices {
  return {
    superagentHandoff: {
      async openTask(input) {
        received.push(input)
        return { sessionId: 'session-1' }
      },
    },
  } as unknown as AgentServices
}

describe('task handoff parameters', () => {
  it('passes the work entry kind and stage range to the main agent', async () => {
    const received: HandoffRequest[] = []
    const receipt = await dispatchHandoff(services(received), context({ taskKind: 'test-design', taskStages: ['analysis', 'testing'] }), 'prompt')
    expect(receipt).toMatchObject({ accepted: true, mode: 'task', sessionId: 'session-1' })
    expect(received).toHaveLength(1)
    expect(received[0]?.kind).toBe('test-design')
    expect(received[0]?.stages).toEqual(['analysis', 'testing'])
  })

  it('falls back to analysis and requirements for pages that only pass an objective', async () => {
    const received: HandoffRequest[] = []
    await dispatchHandoff(services(received), context(), 'prompt')
    expect(received[0]?.kind).toBe('analysis')
    expect(received[0]?.stages).toEqual(['analysis', 'requirements'])
  })

  it('treats an empty stage list as "no entry range" instead of creating an empty ticket', async () => {
    const received: HandoffRequest[] = []
    await dispatchHandoff(services(received), context({ taskKind: 'automation', taskStages: [] }), 'prompt')
    expect(received[0]?.kind).toBe('automation')
    expect(received[0]?.stages).toEqual(['analysis', 'requirements'])
  })
})
