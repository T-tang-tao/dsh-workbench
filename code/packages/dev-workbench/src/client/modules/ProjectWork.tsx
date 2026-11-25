import React, { useEffect, useState } from 'react'
import { ArrowRight, Bot, ListTodo, PlayCircle, Send, Sparkles } from 'lucide-react'
import { Card, Loading, Status, formatTime, type ModuleProps } from '../ui.js'
import { ENTRY_CARDS, entryCard, entryCardContext, type EntryCard } from '../entryCards.js'
import type { SuperagentTaskCard } from '../agent.js'

/**
 * 工作入口区：六张卡片 + 一句话目标。
 * 这里只负责「把要完成的工作说清楚」，不预设角色、不锁定工作流。
 */
export function WorkStart({ cards = ENTRY_CARDS, selected, onSelect, intent, onIntent, disabled, onSubmit }: {
  cards?: readonly EntryCard[]
  selected: string
  onSelect: (id: string) => void
  intent: string
  onIntent: (value: string) => void
  disabled?: boolean
  onSubmit: () => void
}) {
  const card = entryCard(selected) ?? cards[0]
  return <>
    <div className="twb-entry-cards" role="radiogroup" aria-label="工作入口">
      {cards.map(item => <button key={item.id} role="radio" aria-checked={item.id === card?.id} className={item.id === card?.id ? 'twb-entry-card twb-entry-card-active' : 'twb-entry-card'} onClick={() => onSelect(item.id)}>
        <strong>{item.title}</strong>
        <span>{item.description}</span>
      </button>)}
    </div>
    <label className="twb-entry-intent"><span>用一句话说清你要完成什么</span>
      <textarea aria-label="用一句话描述你要完成的工作" rows={2} value={intent} placeholder="例如：把这次登录改造涉及的用例补齐，并分析回归范围" onChange={event => onIntent(event.target.value)} />
    </label>
    <div className="twb-entry-actions">
      <button className="twb-primary" disabled={disabled || !card} onClick={onSubmit}><Send size={14} />准备 Agent 任务</button>
    </div>
  </>
}

/** 工作任务：从任意入口发起，查看进行中的任务与最近执行记录；任务与资产分开存放。 */
export function ProjectWork({ store, state, navigate, onAgent, services }: Pick<ModuleProps, 'store' | 'state' | 'navigate' | 'onAgent' | 'services'>) {
  const projectId = state.filters.projectId
  const projectName = state.project?.project.name || state.project?.project.id || projectId
  const [selected, setSelected] = useState(() => entryCard(store.viewFilter('project-work').query)?.id ?? ENTRY_CARDS[0].id)
  const [intent, setIntent] = useState('')
  const [taskCards, setTaskCards] = useState<SuperagentTaskCard[]>()
  const [taskError, setTaskError] = useState('')
  const [busy, setBusy] = useState(false)
  const card = entryCard(selected) ?? ENTRY_CARDS[0]
  const supervised = services?.superagentProject
  const tasks = state.tasks

  useEffect(() => { if (!store.getSnapshot().tasks) void store.loadTasks(true) }, [store])
  useEffect(() => {
    if (!supervised || !projectId) return
    let alive = true
    supervised.list(projectId).then(rows => { if (alive) setTaskCards(rows) }).catch((error: unknown) => {
      if (alive) setTaskError(error instanceof Error ? error.message : String(error))
    })
    return () => { alive = false }
  }, [supervised, projectId])

  const submit = (): void => {
    if (!card.needsEnv || state.filters.env) {
      onAgent(entryCardContext(card, projectName, { intent, ...(card.needsEnv ? { env: state.filters.env } : {}) }))
      return
    }
    store.fail('这个入口需要测试环境：先在页头选择「当前测试环境」。')
  }
  const openTicket = (ticketId: string): void => {
    if (!supervised) return
    setBusy(true)
    supervised.open(projectId, ticketId).catch((error: unknown) => setTaskError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false))
  }
  // 工作空间的项目分区也要能直达本项目运行控制台：优先打开 Agent Center 项目画布并定位第一个可推进任务单；
  // Agent Center 不可用时回退到原 SuperAgent 主控看板，不阻断既有链路。
  const firstOpenTask = taskCards?.find(item => item.open) ?? taskCards?.[0]
  const openBoard = (): void => {
    if (!firstOpenTask) { setTaskError('本项目还没有任务单；先提交一次工作，再打开项目看板。'); return }
    if (services?.agentCenter) {
      store.openAgentCenter(projectId, firstOpenTask.ticketId)
      navigate('agent-center')
      return
    }
    if (!supervised) { setTaskError('未安装智能任务编排插件，无法打开项目看板。'); return }
    setBusy(true)
    supervised.open(projectId, firstOpenTask.ticketId).catch((error: unknown) => setTaskError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false))
  }
  /** 任务单的成果链接：只做页面跳转与筛选，不复制资产正文。 */
  const openArtifact = (kind: string, id: string): void => {
    if (!id) return
    if (kind === 'requirement') { store.setViewFilter('requirements', { query: id }); navigate('requirements'); return }
    if (kind === 'proposal') { store.setViewFilter('proposals', { query: id }); navigate('proposals'); return }
    if (kind === 'defect') { store.setViewFilter('defects', { query: id }); navigate('defects'); return }
    if (kind === 'feedback') { store.setViewFilter('feedback', { query: id }); navigate('feedback'); return }
    if (kind === 'work') { store.setViewFilter('work-center', { query: id }); navigate('work-center'); return }
    if (kind === 'run') navigate('records')
  }
  const recent = (tasks ?? []).slice(0, 10)

  return <div className="twb-project-workbench">
    <Card label="开始一次工作" title="开始一次工作" icon={<Sparkles size={18} />} hint={`${projectName}：先说要完成什么。系统不问你是什么角色——角色只决定权限与评审责任，不决定入口。提交后打开该项目主控会话，先给分析结论；建单与执行都要你确认，不会直接开始。`}>
      <WorkStart selected={selected} onSelect={setSelected} intent={intent} onIntent={setIntent} onSubmit={submit} />
    </Card>

    <Card label="任务单" title="任务单" icon={<ListTodo size={18} />} hint="本项目的 SuperAgent 任务单；类型、状态、阶段使用中文标签，成果链接指向已经写入的项目资产。" actions={supervised ? <button disabled={busy || !firstOpenTask} title={!taskCards ? '正在读取任务单' : !taskCards.length ? '本项目还没有任务单' : undefined} onClick={openBoard}>打开项目看板</button> : undefined}>
      {!supervised
        ? <p className="twb-muted">未安装智能任务编排插件：这里只显示工作台的 Agent 执行记录；安装后可看到主控生成的任务单。</p>
        : taskError ? <p className="twb-muted">任务单读取失败：{taskError}</p>
          : !taskCards ? <Loading label="正在读取任务单…" />
            : !taskCards.length ? <p className="twb-muted">当前项目还没有任务单；上面提交一次工作后会在主控会话里生成。</p>
              : <ul className="twb-task-list">{taskCards.map(item => <li key={item.ticketId}>
                <div>
                  <strong>{item.title}</strong>
                  <p className="twb-muted">{item.taskTypeLabel || '任务'} · {item.statusLabel || item.status} · {item.stageLabel || item.stage}{item.waitingOnLabel ? ` · ${item.waitingOnLabel}` : ''} · {formatTime(item.updatedAt)}{item.blockedReason ? ` · ${item.blockedReason}` : ''}</p>
                  {(item.source || item.work) && <p className="twb-muted">{item.source ? `来源：${item.source.label}${item.source.title ? ` · ${item.source.title}` : ''}` : ''}{item.source && item.work ? ' · ' : ''}{item.work ? `工作任务 ${item.work.title}` : ''}</p>}
                  {!!item.artifacts?.length && <p className="twb-muted twb-inline-actions">成果：{item.artifacts.map((artifact, index) => <React.Fragment key={`${artifact.kind}:${artifact.id}`}>{index > 0 && ' · '}<button className="twb-link" onClick={() => openArtifact(artifact.kind, artifact.id)}>{artifact.title || `${artifact.kind} ${artifact.id}`}</button></React.Fragment>)}</p>}
                </div>
                <div className="twb-task-actions">
                  {item.open && <span className="twb-badge">待推进</span>}
                  <button className="twb-link" disabled={busy} onClick={() => openTicket(item.ticketId)}>打开任务单<ArrowRight size={13} /></button>
                </div>
              </li>)}</ul>}
    </Card>

    <Card label="最近执行记录" title="最近执行记录" icon={<Bot size={18} />} hint="工作台发起的 Agent 任务与测试执行记录；详细日志与证据在「Agent 中心 · 执行记录」。">
      {!tasks ? <Loading label="正在读取执行记录…" />
        : !recent.length ? <p className="twb-muted">还没有执行记录。</p>
          : <ul className="twb-task-list">{recent.map(task => <li key={task.taskId}>
            <div><strong>{task.suite || task.taskId}</strong><p className="twb-muted">{task.projectId} · {task.env || '无环境'} · {formatTime(task.createdAt)}</p></div>
            <div className="twb-task-actions"><Status value={task.status} />{task.archiveComplete && <span className="twb-badge">{task.effectivePass ? '有效通过' : '未通过'}</span>}<button className="twb-link" onClick={() => navigate('records')}>查看<PlayCircle size={13} /></button></div>
          </li>)}</ul>}
      <button className="twb-link" onClick={() => navigate('records')}>全部执行记录<ArrowRight size={13} /></button>
    </Card>

    <Card label="结果去哪" title="结果去哪">
      <ul className="twb-muted twb-flow-list">
        <li>任务过程与执行证据留在「Agent 执行记录」，不会直接改正式资产。</li>
        <li>经过你评审的需求、产品文档、用例、方案才写成项目资产；它们会进入「共同资产」并在「产品生命线」反映阶段变化。</li>
        <li>跨阶段、跨资产或需要统一验收的工作，交给主控 Agent 编排；单个专业页的咨询仍走原页面。</li>
      </ul>
    </Card>
  </div>
}
