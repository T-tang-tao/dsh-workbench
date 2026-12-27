import { describe, expect, it } from 'vitest'
import type { TaskWorkflow, WorkflowNode } from '../../src/superagent/shared/api.ts'
import { activeNodes, buildStageRail, recentItems, taskCardView, taskGroup, visibleTaskGroups } from '../../src/superagent/client/model.ts'
import { clip, isLong, PREVIEW_CHARS } from '../../src/superagent/client/fold.ts'

function node(overrides: Partial<WorkflowNode> & { nodeId: string }): WorkflowNode {
  return {
    kind: 'stage',
    role: 'developer',
    roleLabel: '开发工程师',
    status: 'PENDING',
    title: '节点',
    summary: '',
    artifacts: [],
    canOpenSession: false,
    ...overrides,
  }
}

function task(overrides: Partial<TaskWorkflow> = {}): TaskWorkflow {
  const base: TaskWorkflow = {
    ticket: {
      ticketId: 'T-1', title: '标题', goal: '目标', status: 'IN_PROGRESS', stage: 'design',
      attempt: 1, maxAttempts: 3, contextStatus: 'complete', createdAt: '2026-11-04T00:00:00.000Z',
      updatedAt: '2026-11-04T00:10:00.000Z', acceptance: [], artifacts: [], pendingApprovals: 0,
    } as unknown as TaskWorkflow['ticket'],
    nodes: [],
    edges: [],
    currentStage: 'design',
    currentStageLabel: '方案',
    flowLabel: '标准流程',
    nextAction: { kind: 'start', label: '开始', detail: '推进方案阶段' },
    context: { status: 'complete', importedStages: [], artifacts: [] } as unknown as TaskWorkflow['context'],
    progress: { passed: 2, total: 6, percent: 33 },
    pendingApprovals: 0,
    updatedAt: '2026-11-04T00:10:00.000Z',
  }
  return { ...base, ...overrides }
}

describe('buildStageRail', () => {
  it('distinguishes imported baselines, ready stages, and actual completed execution', () => {
    const routed = task({
      ticket: {...task().ticket, status:'READY', stage:'development', stages:[
        {name:'analysis',status:'PASSED'}, {name:'design',status:'PASSED'}, {name:'development',status:'READY'}, {name:'testing',status:'PENDING'},
      ]},
      currentStage:'development',
      nodes:[
        node({nodeId:'import-analysis',kind:'imported',stage:'analysis',imported:true,status:'IMPORTED'}),
        node({nodeId:'actual-design',stage:'design',status:'PASSED',attempt:1}),
        node({nodeId:'ready-development',stage:'development',status:'READY'}),
      ],
    })
    expect(buildStageRail(routed,true).map(x=>[x.stage,x.state,x.stateLabel])).toEqual([
      ['analysis','muted','历史导入'],['design','ok','已完成'],['development','muted','待执行'],['testing','muted','未开始'],
    ])
    expect(buildStageRail(routed).find(x=>x.stage==='analysis')).toMatchObject({state:'muted',stateLabel:'历史导入'})
    expect(buildStageRail(routed).find(x=>x.stage==='development')).toMatchObject({state:'muted',stateLabel:'待执行'})
    // The default rail still prioritizes observed activity over a stale saved READY receipt.
    const active = {...routed,nodes:[...routed.nodes,node({nodeId:'running-development',stage:'development',status:'RUNNING',attempt:1})]}
    expect(buildStageRail(active).find(x=>x.stage==='development')).toMatchObject({state:'active',stateLabel:'执行中'})
    // The stored import receipt must not disguise a real subsequent execution.
    const rerun = {...routed,nodes:[...routed.nodes,node({nodeId:'actual-analysis',stage:'analysis',status:'PASSED',attempt:1})]}
    expect(buildStageRail(rerun,true)[0]).toMatchObject({state:'ok',stateLabel:'已完成'})
  })

  it('shows only recorded stages and their saved status for the actual project workflow', () => {
    const ticket = { ...task().ticket, stages: [
      { name: 'analysis', status: 'PASSED' },
      { name: 'development', status: 'RUNNING' },
      { name: 'testing', status: 'PENDING' },
    ] } satisfies TaskWorkflow['ticket']
    const routed = task({ ticket, currentStage: 'development' })
    expect(buildStageRail(routed, true).map(item => [item.stage, item.state])).toEqual([
      ['analysis', 'ok'], ['development', 'active'], ['testing', 'muted'],
    ])
    expect(buildStageRail(task(), true)).toEqual([])
  })
  it('固定六段并带上中文标签', () => {
    const rail = buildStageRail(task())
    expect(rail.map(segment => segment.stage)).toEqual([
      'analysis', 'requirements', 'design', 'development', 'testing', 'delivery',
    ])
    expect(rail.map(segment => segment.label)).toEqual(['分析', '需求', '方案', '开发', '测试', '交付'])
  })

  it('已通过阶段为 ok、当前阶段为 active、其后为 muted', () => {
    const rail = buildStageRail(task())
    expect(rail[0].state).toBe('ok')
    expect(rail[1].state).toBe('ok')
    expect(rail[2].state).toBe('active')
    expect(rail[2].current).toBe(true)
    expect(rail[3].state).toBe('muted')
  })

  it('节点阻塞优先于当前阶段，失败也算阻塞色', () => {
    const rail = buildStageRail(task({
      nodes: [node({ nodeId: 'n1', stage: 'development', status: 'BLOCKED' })],
    }))
    expect(rail[3].state).toBe('bad')
    expect(rail[3].stateLabel).toBe('阻塞')
  })

  it('待验收节点给 warn，已通过给 ok', () => {
    const rail = buildStageRail(task({
      nodes: [
        node({ nodeId: 'n1', stage: 'testing', status: 'REVIEW' }),
        node({ nodeId: 'n2', stage: 'delivery', status: 'PASSED' }),
      ],
    }))
    expect(rail[4].state).toBe('warn')
    expect(rail[5].state).toBe('ok')
  })

  it('汇总尝试次数、产物数与耗时', () => {
    const rail = buildStageRail(task({
      nodes: [node({
        nodeId: 'n1', stage: 'design', status: 'PASSED', attempt: 2,
        artifacts: [
          { kind: 'proposal', id: 'p1', title: '方案一' },
          { kind: 'requirement', id: 'r1', title: '需求一' },
        ],
        metrics: { messages: 4, toolCalls: 2, durationMs: 12 * 60_000 },
      })],
    }))
    const design = rail[2]
    expect(design.attempt).toBe(2)
    expect(design.artifacts).toBe(2)
    expect(design.durationMs).toBe(720_000)
    expect(design.summary).toBe('2 次派工 · 2 个产物 · 12m')
  })

  it('已取消任务不再把残留的当前阶段投影成执行中', () => {
    const rail = buildStageRail(task({
      ticket: { ...task().ticket, status: 'CANCELLED', stage: 'design' },
      currentStage: 'design',
      nodes: [node({ nodeId: 'n1', stage: 'design', status: 'CANCELLED' })],
    }))
    expect(rail[2].state).toBe('bad')
    expect(rail[2].stateLabel).toBe('已取消')
    expect(rail[2].current).toBe(false)
  })

  it('没有节点时摘要留空，状态词只由 stateLabel 显示', () => {
    const rail = buildStageRail(task())
    expect(rail[3].summary).toBe('')
    expect(rail[3].stateLabel).toBe('未开始')
  })
})

describe('recentItems', () => {
  it('阻塞原因排在最前，且最多三条', () => {
    const items = recentItems(task({
      ticket: { ...task().ticket, blockedReason: '缺 2 条验收证据' },
      pendingApprovals: 2,
      lastEvent: { at: '2026-11-04T00:09:00.000Z', type: 'progress', message: '开发完成，等待验收' },
    }))
    expect(items).toHaveLength(3)
    expect(items[0].text).toBe('阻塞：缺 2 条验收证据')
    expect(items[0].tone).toBe('bad')
    expect(items[1].text).toBe('2 项审批等你处理')
    expect(items[2].text).toBe('开发完成，等待验收')
    expect(items[2].at).toBe('2026-11-04T00:09:00.000Z')
  })

  it('等待态说清等什么，不显示灰按钮理由', () => {
    const items = recentItems(task({
      nextAction: { kind: 'wait', label: '等待', detail: '等开发工程师汇报' },
    }))
    expect(items[0].text).toBe('等待：等开发工程师汇报')
    expect(items[0].tone).toBe('muted')
  })

  it('上下文缺失与过期都进入最近发生', () => {
    const missing = recentItems(task({ context: { status: 'missing', missing: ['需求'], stale: [], importedStages: [], artifacts: [] } as unknown as TaskWorkflow['context'] }))
    expect(missing[0].text).toBe('缺少上下文：需求')
    const stale = recentItems(task({ context: { status: 'stale', missing: [], stale: ['方案已更新'], importedStages: [], artifacts: [] } as unknown as TaskWorkflow['context'] }))
    expect(stale[0].text).toBe('上下文已过期：方案已更新')
  })

  it('没有异常时只留最后一条事件', () => {
    const items = recentItems(task({
      lastEvent: { at: '2026-11-04T00:09:00.000Z', type: 'progress', message: '还在写方案' },
    }))
    expect(items).toHaveLength(1)
    expect(items[0].text).toBe('还在写方案')
  })
})

describe('activeNodes', () => {
  it('占位节点（0 消息 0 工具、无产物无摘要）不算执行记录', () => {
    const placeholder = node({ nodeId: 'n0', metrics: { messages: 0, toolCalls: 0 } })
    expect(activeNodes([placeholder])).toHaveLength(0)
  })

  it('有消息、工具、产物、摘要或历史导入的节点保留', () => {
    const withMessages = node({ nodeId: 'n1', metrics: { messages: 3, toolCalls: 0 } })
    const withTools = node({ nodeId: 'n2', metrics: { messages: 0, toolCalls: 2 } })
    const withArtifact = node({ nodeId: 'n3', artifacts: [{ kind: 'doc', id: 'a1', title: '方案' } as never] })
    const withSummary = node({ nodeId: 'n4', summary: '写完了' })
    const imported = node({ nodeId: 'n5', imported: true })
    expect(activeNodes([withMessages, withTools, withArtifact, withSummary, imported])).toHaveLength(5)
  })

  it('空数组返回空', () => {
    expect(activeNodes([])).toEqual([])
  })
})

describe('fold', () => {
  it('短文本原样返回，长文本截断加省略号', () => {
    expect(clip('短')).toBe('短')
    const long = 'a'.repeat(PREVIEW_CHARS + 10)
    expect(clip(long).endsWith('…')).toBe(true)
    expect(clip(long).length).toBe(PREVIEW_CHARS + 1)
  })

  it('空值与空白给空串，isLong 只对超长文本为真', () => {
    expect(clip(undefined)).toBe('')
    expect(clip('   ')).toBe('')
    expect(isLong('a'.repeat(PREVIEW_CHARS))).toBe(false)
    expect(isLong('a'.repeat(PREVIEW_CHARS + 1))).toBe(true)
  })
})

describe('taskGroup', () => {
  it('待启动任务不算进行中', () => {
    expect(taskGroup('REVIEW')).toBe('review')
    expect(taskGroup('PAUSED')).toBe('review')
    expect(taskGroup('BLOCKED')).toBe('blocked')
    expect(taskGroup('FAILED')).toBe('blocked')
    expect(taskGroup('COMPLETED')).toBe('done')
    expect(taskGroup('CANCELLED')).toBe('done')
    expect(taskGroup('READY')).toBe('ready')
    expect(taskGroup('IN_PROGRESS')).toBe('running')
  })
})

describe('taskCardView', () => {
  it('固定三层：标题、类型 + 相对时间、阶段', () => {
    const card = taskCardView(task())
    expect(card.ticketId).toBe('T-1')
    expect(card.title).toBe('标题')
    expect(card.stage).toBe('方案')
    expect(card.updated).toMatch(/^\d{2}\/\d{2}$/)
    expect(card.type.length).toBeGreaterThan(0)
  })

  it('下一步与类型同义时不再重复同一句话', () => {
    const card = taskCardView(task())
    const same = taskCardView(task({ nextAction: { ...task().nextAction, label: card.type } as TaskWorkflow['nextAction'] }))
    expect(same.action).toBeUndefined()
    const distinct = taskCardView(task({ nextAction: { ...task().nextAction, label: '去验收' } as TaskWorkflow['nextAction'] }))
    expect(distinct.action).toBe('去验收')
  })

  it('语序颠倒的同义措辞也只保留动作', () => {
    const review = taskCardView(task({
      currentStage: 'analysis',
      ticket: { ...task().ticket, status: 'REVIEW' } as TaskWorkflow['ticket'],
      nextAction: { kind: 'review', label: '验收分析', detail: '' } as TaskWorkflow['nextAction'],
    }))
    expect(review.action).toBe('验收分析')
    expect(review.stage).toBeUndefined()
  })

  it('动作里已经带了阶段词时只留下动作', () => {
    const card = taskCardView(task({
      currentStage: 'requirements',
      nextAction: { kind: 'retry', label: '重试需求', detail: '' } as TaskWorkflow['nextAction'],
    }))
    expect(card.stage).toBeUndefined()
  })

  it('动作里已经带了工作类型时不再追加阶段', () => {
    const card = taskCardView(task({
      currentStage: 'analysis',
      ticket: { ...task().ticket, kind: 'test-design' } as TaskWorkflow['ticket'],
      nextAction: { kind: 'review', label: '验收测试设计', detail: '' } as TaskWorkflow['nextAction'],
    }))
    expect(card.type).toBe('测试设计')
    expect(card.action).toBe('验收测试设计')
    expect(card.stage).toBeUndefined()
  })
})

describe('visibleTaskGroups', () => {
  const withStatus = (status: string, ticketId: string, title: string): TaskWorkflow => {
    const base = task()
    return { ...base, ticket: { ...base.ticket, ticketId, title, status } as TaskWorkflow['ticket'] }
  }

  it('没有关键词时按五组固定顺序返回，空组也保留', () => {
    const groups = visibleTaskGroups([
      withStatus('IN_PROGRESS', 'T-2', '进行二'),
      withStatus('REVIEW', 'T-1', '评审一'),
      withStatus('READY', 'T-0', '待启动'),
    ], '')
    expect(groups.map(group => group.key)).toEqual(['ready', 'review', 'running', 'blocked', 'done'])
    expect(groups[0].items.map(item => item.ticket.ticketId)).toEqual(['T-0'])
    expect(groups[1].items.map(item => item.ticket.ticketId)).toEqual(['T-1'])
    expect(groups[2].items.map(item => item.ticket.ticketId)).toEqual(['T-2'])
    expect(groups[3].items).toHaveLength(0)
  })

  it('按标题、ID 与目标过滤，空白关键词等于不过滤', () => {
    const tasks = [withStatus('REVIEW', 'T-1', '评审一'), withStatus('IN_PROGRESS', 'T-2', '进行二')]
    const byTitle = visibleTaskGroups(tasks, '评审')
    expect(byTitle[1].items).toHaveLength(1)
    expect(byTitle[1].items[0].ticket.ticketId).toBe('T-1')
    expect(visibleTaskGroups(tasks, 't-2')[2].items).toHaveLength(1)
    expect(visibleTaskGroups(tasks, '   ')[1].items).toHaveLength(1)
  })
})
