import { describe, expect, it } from 'vitest'
import { collectDrafts, DRAFT_TOOL, draftRequestId, resultDraft, taskHandoffMessage } from '../src/client/draft.ts'

describe('task draft result parsing', () => {
  it('reads the complete draft from the tool result payload', () => {
    const draft = {
      draft: true,
      projectId: 'workbench-flow-demo',
      title: '对话任务卡链路验证',
      goal: '验证任务卡可修改并在确认后下发',
      kind: 'requirement',
      acceptance: [{ acId: 'AC-1', text: '卡片显示修改与执行按钮' }],
    }
    const block = {
      kind: 'tool-result',
      content: [{ type: 'text', text: JSON.stringify(draft) }],
      isError: false,
    }

    expect(resultDraft(block)).toMatchObject({
      projectId: 'workbench-flow-demo',
      title: '对话任务卡链路验证',
      goal: '验证任务卡可修改并在确认后下发',
      draft: true,
    })
  })

  it('ignores non-draft and error payloads', () => {
    expect(resultDraft({ content: [{ type: 'text', text: 'Error: 会话未注册' }] })).toBeUndefined()
    expect(resultDraft({ content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] })).toBeUndefined()
    expect(resultDraft(undefined)).toBeUndefined()
  })
})

describe('draft collection', () => {
  const node = (callId: string, time: number, title = '按 Agent 过滤任务') => ({
    kind: 'tool-result',
    name: DRAFT_TOOL,
    callId,
    time,
    content: [{
      type: 'text',
      text: JSON.stringify({
        draft: true,
        projectId: 'workbench-flow-demo',
        title,
        goal: '在任务列表增加按 Agent 名称过滤',
      }),
    }],
    isError: false,
  })

  it('keeps the newest result and folds identical drafts from one turn', () => {
    const entries = collectDrafts([node('old', 100), node('new', 200)], [])
    expect(entries).toHaveLength(1)
    expect(entries[0].callId).toBe('new')
    expect(entries[0].duplicates).toBe(1)
    expect(entries[0].phase).toBe('result')
  })

  it('shows a running draft before the result arrives', () => {
    const entries = collectDrafts([], [{ callId: 'running', name: DRAFT_TOOL, time: 10 }])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ callId: 'running', phase: 'preparing', running: true })
  })

  it('keeps different drafts as separate entries', () => {
    const entries = collectDrafts([node('a', 100, '需求 A'), node('b', 200, '需求 B')], [])
    expect(entries.map(entry => entry.callId)).toEqual(['b', 'a'])
  })
})

describe('task handoff', () => {
  it('uses the call id as the idempotent ticket request id', () => {
    expect(draftRequestId('call-1')).toBe('draft:call-1')
  })

  it('names the source and asks the main Agent for exactly one draft card', () => {
    const message = taskHandoffMessage({
      title: '问题反馈转需求',
      projectId: 'workbench-flow-demo',
      body: '反馈内容',
      origin: { kind: 'feedback', id: 'FB-1', title: '测试测试' },
      acceptance: '只写 draft 需求',
      kind: 'analysis',
      stages: ['analysis', 'requirements'],
    })
    expect(message).toContain('来源：测试测试（feedback FB-1）')
    expect(message).toContain('只调用一次 dsh_superagent_draft')
    expect(message).toContain('不要直接调用 dsh_superagent_submit')
  })
})
