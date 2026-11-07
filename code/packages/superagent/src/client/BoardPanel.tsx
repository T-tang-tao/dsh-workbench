import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type {
  AttachContextInput, Autonomy, NextAction, ProjectPolicy, StageName, TaskWorkflow, TicketStatus,
  WorkflowNode, WorkbenchContextItem,
} from '../shared/api.ts'
import type { SuperagentStore } from './store.ts'
import { switchProject, type SuperagentServices } from './session.ts'
import { RequirementComposer } from './RequirementComposer.tsx'
import { TicketModal } from './TicketModal.tsx'
import {
  KIND_LABEL, NODE_STATUS_LABEL, STAGE_LABEL, STATUS_LABEL, WAITING_ON_LABEL, advanceHint, clock, duration,
  statusClass, statusPhrase, taskTypeLabel, time,
} from './labels.ts'
import { activeNodes, buildStageRail, recentItems, taskCardView, visibleTaskGroups, type StageSegment } from './model.ts'
import { clip } from './fold.ts'
import { buildFleetForest } from './fleet/fleetForest.ts'
import { AgentGraph } from './fleet/AgentGraph.tsx'
import { AgentTeam } from './fleet/AgentTeam.tsx'
import { PulseEvents } from './fleet/PulseEvents.tsx'
import { PulseHeader } from './fleet/PulseHeader.tsx'
import { PulseTasks } from './fleet/PulseTasks.tsx'
import { PulseTimeline } from './fleet/PulseTimeline.tsx'

/** Right-side SuperAgent workspace: task list, current workflow and live context. */
export function SuperagentBoard({ store, services, sessionId }: {
  store: SuperagentStore
  services: SuperagentServices
  sessionId: string
}) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const [modal, setModal] = useState<string>()
  const [drawer, setDrawer] = useState(false)
  const [composer, setComposer] = useState(false)
  const [policyOpen, setPolicyOpen] = useState(false)
  // §11 共享选中态：单一紧凑看板，一处选中收窄协作图 / 团队 / 通讯 / 任务四块。
  // 会话内内存态，不建 Context/Provider/总线，也不做双视图切换。
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  // 通讯记录里的协作泳道默认折叠，展开才渲染，保持看板紧凑。
  const [timelineOpen, setTimelineOpen] = useState(false)
  // 切换项目要重开主控会话，期间禁用选择器，避免连点切换互相打断。
  const [switching, setSwitching] = useState(false)

  useEffect(() => {
    void (async () => {
      await store.connect()
      await store.attachSession(sessionId)
    })()
  }, [store, sessionId])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void store.refresh()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [store])

  const workflow = snap.workflow
  const tasks = workflow?.tasks ?? snap.board?.tasks ?? []
  const selectedId = snap.selectedTicketId ?? tasks[0]?.ticket.ticketId
  const task = tasks.find(item => item.ticket.ticketId === selectedId) ?? tasks[0]
  const project = workflow?.project ?? snap.board?.project
    ?? snap.workspace?.projects.find(item => item.id === snap.projectId)
  const recent = task ? recentItems(task) : []
  const [traceOpen, setTraceOpen] = useState(true)
  const [guideKey, setGuideKey] = useState(0)
  const mainRef = useRef<HTMLElement | null>(null)
  const activeTicketId = task?.ticket.ticketId

  // 切任务后回到顶部：上一张任务的滚动位置对下一张任务没有意义。
  // 协作图保持用户当前的开合选择，不在切任务时替他决定。
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [activeTicketId])

  if (!project) {
    return (
      <div className="sa-hub">
        <div className="sa-app-head">
          <span className="sa-mark">SA</span>
          <div><h2>SuperAgent</h2><p>智能任务编排</p></div>
        </div>
        <div className="sa-app-empty">
          <p>{snap.loading ? '正在读取工作台…' : snap.error ?? '没有读取到工作台项目。'}</p>
          <button className="sa-btn" onClick={() => void store.connect().then(() => store.refresh())}>重试</button>
        </div>
      </div>
    )
  }

  const openTask = (item: TaskWorkflow): void => { void store.select(item.ticket.ticketId) }
  const openConversation = (item?: TaskWorkflow): void => {
    const targetTask = item ?? task ?? tasks[0]
    const active = targetTask?.nodes.find(node => node.sessionId && ['RUNNING', 'STARTING'].includes(node.status))
    const target = active?.sessionId ?? targetTask?.nodes.find(node => node.sessionId)?.sessionId ?? workflow?.orchestratorSessionId
    if (!target) return
    services.openConversation(target)
  }
  const autonomy = workflow?.autonomy ?? snap.board?.autonomy ?? 'confirm'
  const health = snap.board?.health
  // 切换项目只列工作区已登记项目；当前项目不在列表里时也补进去，否则受控 select 的
  // value 会落到别的选项上。
  const projects = snap.workspace?.projects ?? []
  const projectOptions = projects.some(item => item.id === project.id) ? projects : [project, ...projects]
  const switchToProject = (nextProjectId: string): void => {
    if (nextProjectId === project.id || switching) return
    setSwitching(true)
    void switchProject(store, services, nextProjectId)
      .catch((reason: unknown) => {
        store.notify(`切换项目失败：${reason instanceof Error ? reason.message : String(reason)}`)
      })
      .finally(() => setSwitching(false))
  }
  const toggleAutonomy = (): void => {
    void store.setAutonomy(autonomy === 'auto' ? 'confirm' : 'auto')
  }
  const act = (action: NextAction['kind']): void => {
    if (!task) return
    if (action === 'provide-context') { setDrawer(true); return }
    if (action === 'review' || action === 'approve') { setModal(task.ticket.ticketId); return }
    if (action === 'start' || action === 'continue') { void store.action(action, task.ticket.ticketId); return }
    if (action === 'retry') void store.retry(task.ticket.ticketId, 'new-session')
  }

  // 单一紧凑看板公共数据：谱系森林（按血缘分层），全部只读派生。
  const forest = task ? buildFleetForest(task) : undefined
  const fleetProps = task ? {
    task, store, services,
    selectedNodeId, onFocus: setSelectedNodeId,
    onOpenConversation: (id: string) => services.openConversation(id),
    onOpenRecord: () => setModal(task.ticket.ticketId),
    onProvide: () => setDrawer(true),
  } : undefined

  return (
    <div className="sa-hub">
      <header className="sa-app-head">
        <span className="sa-mark">SA</span>
        <div className="sa-app-title">
          <h2>SuperAgent</h2>
          <p><span className={`sa-live ${snap.realtime}`} />智能任务编排</p>
        </div>
        <div className="sa-app-tools">
          {tasks.length > 0 && (
            <select
              className="sa-select sa-task-select"
              value={selectedId ?? ''}
              onChange={event => {
                const item = tasks.find(task => task.ticket.ticketId === event.target.value)
                if (item) openTask(item)
              }}
              aria-label="切换任务"
            >
              {tasks.map(item => (
                <option key={item.ticket.ticketId} value={item.ticket.ticketId}>
                  {taskTypeLabel(item)} · {item.ticket.title}
                </option>
              ))}
            </select>
          )}
          <select
            className="sa-select sa-project-select"
            value={project.id}
            onChange={event => switchToProject(event.target.value)}
            aria-label="切换项目"
            title={switching ? '正在切换项目…' : `当前项目：${project.name}`}
            disabled={switching}
          >
            {projectOptions.map(item => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          <button className="sa-btn sa-write-btn" onClick={() => setComposer(true)}>＋ 写需求</button>
          <button className="sa-icon-btn" onClick={() => void store.refresh()} title="刷新" aria-label="刷新任务">↻</button>
          <button className="sa-icon-btn" onClick={() => { try { window.localStorage.removeItem(GUIDE_KEY) } catch { /* 隐私模式忽略 */ } setGuideKey(key => key + 1) }} title="查看使用引导" aria-label="查看使用引导">?</button>
          <button className="sa-icon-btn" onClick={() => openConversation()} title="打开主控会话" aria-label="打开主控会话" disabled={!task && !workflow?.orchestratorSessionId}>◫</button>
        </div>
      </header>

      {snap.error && <p className="sa-app-error">{snap.error}</p>}
      {snap.notice && <p className="sa-app-notice">{snap.notice}</p>}
      {health && (health.effectsFailed > 0 || health.queue > 0) && (
        <p className="sa-app-notice">
          {health.workers}/{health.maxWorkers} 个 Worker 在跑
          {health.queue > 0 ? ` · ${health.queue} 个排队` : ''}
          {health.effectsPending > 0 ? ` · ${health.effectsPending} 条投递待重试` : ''}
          {health.effectsFailed > 0 ? ` · ${health.effectsFailed} 条投递失败` : ''}
        </p>
      )}

      <BoardGuide key={guideKey} onOpenSession={() => openConversation()} onCompose={() => setComposer(true)} />

      <div className="sa-app-body">
        <aside className="sa-side">
          <div className="sa-side-head">
            <h3>任务</h3>
            <span>{tasks.length}</span>
          </div>
          <TaskList tasks={tasks} selected={task?.ticket.ticketId ?? ''} onSelect={openTask} />
          <div className="sa-side-foot">
            <AutonomySwitch autonomy={autonomy} onToggle={toggleAutonomy} />
            <button className="sa-btn small sa-policy-btn" onClick={() => setPolicyOpen(true)}>项目策略</button>
          </div>
        </aside>

        <main className="sa-main" ref={mainRef}>
          {!task && (
            <div className="sa-app-empty">
              <strong>这个项目还没有任务</strong>
              <p>在左侧主控会话里说清目标，SuperAgent 会判断是直接回答、建单，还是拆成多个任务。</p>
              <p className="sa-muted">建单后，这里会显示当前状态、下一步和阶段轨道。</p>
              <button className="sa-btn" onClick={() => openConversation()}>打开主控会话</button>
            </div>
          )}

          {task && (
            <>
              <section className="sa-task-head">
                <div className="sa-task-head-top">
                  <span className="sa-ticket-id">{task.ticket.ticketId}</span>
                  <span className={`sa-pill type`}>{taskTypeLabel(task)}</span>
                  <span className={`sa-pill ${statusClass(task.ticket.status)}`}>{STATUS_LABEL[task.ticket.status]}</span>
                  {task.pendingApprovals > 0 && <span className="sa-pill warn">{task.pendingApprovals} 项待审批</span>}
                </div>
                <h1>{task.ticket.title}</h1>
                <p className="sa-task-phrase">{statusPhrase(task.ticket.status, task.currentStageLabel, task.ticket.attempt)}</p>
                {task.ticket.blockedReason && <p className="sa-task-blocked">{task.ticket.blockedReason}</p>}
                <p className="sa-task-goal">{task.ticket.goal}</p>
                <div className="sa-task-meta">
                  <span>{task.flowLabel}</span>
                  {task.ticket.waitingOn && task.ticket.waitingOn !== 'none' && (
                    <span>
                      {task.ticket.waitingOn === 'queue' && task.queuePosition
                        ? `队列第 ${task.queuePosition} 位 · 等 Worker 槽`
                        : WAITING_ON_LABEL[task.ticket.waitingOn]}
                    </span>
                  )}
                  <span>第 {Math.min(task.progress.passed + 1, task.progress.total)}/{task.progress.total} 步 · {task.progress.percent}%</span>
                  <span>上下文{task.context.status === 'complete' ? '完整' : task.context.status === 'missing' ? '缺失' : '已过期'}</span>
                  {task.ticket.attempt > 0 && <span>第 {task.ticket.attempt} 次尝试</span>}
                  <button className="sa-text-btn" onClick={() => setModal(task.ticket.ticketId)}>完整记录</button>
                </div>
                <StageRail
                  segments={buildStageRail(task)}
                  passed={task.progress.passed}
                  total={task.progress.total}
                  onOpen={node => {
                    if (!node.sessionId) return
                    services.openConversation(node.sessionId!)
                  }}
                  onSelect={() => setModal(task.ticket.ticketId)}
                />
              </section>

              {/* 单一紧凑看板：一行摘要条，无双视图切换。 */}
              {forest && fleetProps && <PulseHeader {...fleetProps} forest={forest} />}

              <section className="sa-trace">
                <header className="sa-section-head">
                  <button
                    type="button"
                    className="sa-section-toggle"
                    onClick={() => setTraceOpen(open => !open)}
                    aria-expanded={traceOpen}
                  >
                    <span className="sa-section-title">Agent 协作图</span>
                    <span className="sa-section-hint">{traceOpen ? '收起' : '展开执行图'}</span>
                  </button>
                </header>
                {traceOpen && forest && fleetProps && (
                  /* 谱系网络紧凑化：保留 .sa-node.next / .sa-node-cta button 让 onLocate 照常定位。 */
                  <AgentGraph
                    {...fleetProps}
                    forest={forest}
                    onOpen={node => {
                      if (!node.sessionId) return
                      services.openConversation(node.sessionId!)
                    }}
                    onSelect={() => setModal(task.ticket.ticketId)}
                    onAct={kind => act(kind)}
                    onProvide={() => setDrawer(true)}
                  />
                )}

                <TaskActions
                  task={task}
                  act={act}
                  hidePrimary={traceOpen && Boolean(nextStageNode(task))}
                  onLocate={() => {
                    const card = mainRef.current?.querySelector<HTMLElement>('.sa-node.next')
                    card?.scrollIntoView({ block: 'center', behavior: 'smooth' })
                    card?.querySelector<HTMLElement>('.sa-node-cta button')?.focus()
                  }}
                  onProvide={() => setDrawer(true)}
                  onOpenConversation={() => openConversation(task)}
                  onOpenRecord={() => setModal(task.ticket.ticketId)}
                />
              </section>

              {/* Agent 团队：成员卡 + 就地展开检视（收编原独立抽屉）。 */}
              {forest && fleetProps && <AgentTeam {...fleetProps} forest={forest} />}

              {/* 任务看板：协作任务 Kanban，紧凑化保留。 */}
              {fleetProps && <PulseTasks {...fleetProps} />}

<ContextStrip task={task} onProvide={() => setDrawer(true)} onRefresh={() => void store.refreshContext(task.ticket.ticketId)} />

              <section className="sa-recent">
                <header className="sa-section-head">
                  <h3>通讯记录</h3>
                  <span>消息 · 汇报 · 委派</span>
                </header>
                {/* 跨 Agent 协作泳道默认折叠，展开才渲染，保持看板紧凑。 */}
                {forest && fleetProps && (
                  <div className="fleet-timeline-fold">
                    <button
                      type="button"
                      className="sa-section-toggle"
                      onClick={() => setTimelineOpen(open => !open)}
                      aria-expanded={timelineOpen}
                    >
                      <span className="sa-section-title">跨 Agent 协作泳道</span>
                      <span className="sa-section-hint">{timelineOpen ? '收起' : '展开'}</span>
                    </button>
                    {timelineOpen && <PulseTimeline {...fleetProps} forest={forest} />}
                  </div>
                )}
                {fleetProps ? (
                  /* 事件检查：合并消息 / 汇报 / 委派 / 审批；sa-recent-actions 三按钮仍由下方原样渲染。 */
                  <PulseEvents {...fleetProps} />
                ) : recent.length > 0 ? (
                  <ul className="sa-recent-list">
                    {recent.map(item => (
                      <li key={`${item.tone}:${item.text}`} className="sa-event">
                        <span className={`sa-dot ${item.tone}`} />
                        {item.at && <time>{clock(item.at)}</time>}
                        <span className="sa-event-text">{item.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="sa-muted">还没有执行事件。启动任务后，这里合并显示事件、汇报与审批。</p>
                )}
                <div className="sa-recent-actions">
                  <button className="sa-text-btn" onClick={() => setDrawer(true)}>补充或调整上下文</button>
                  <button className="sa-text-btn" onClick={() => openConversation(task)}>打开会话</button>
                  <button className="sa-text-btn" onClick={() => setModal(task.ticket.ticketId)}>完整记录</button>
                </div>
              </section>


            </>
          )}
        </main>
      </div>

      {drawer && task && <ContextDrawer store={store} task={task} onClose={() => setDrawer(false)} />}
      {modal && <TicketModal store={store} services={services} ticketId={modal} onClose={() => setModal(undefined)} />}
      {policyOpen && (
        <PolicyDialog
          policy={snap.policy}
          onSave={patch => store.savePolicy(patch)}
          onClose={() => setPolicyOpen(false)}
        />
      )}
      {composer && (
        <RequirementComposer
          store={store}
          services={services}
          onClose={() => setComposer(false)}
          onSent={() => {
            setComposer(false)
            store.notify('已把需求交给主控 Agent，接下来由它判断是否建单和如何下发。')
          }}
        />
      )}
    </div>
  )
}

/**
 * 段内证据正文默认只占三行：这块宽度下一行约 40 字，超过就折叠，
 * 避免一段长文把「下一步」挤出首屏。展开后仍受 clip 的 600 字上限保护。
 */
const SUMMARY_CLAMP_CHARS = 120

function NodeSummary({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const foldable = text.length > SUMMARY_CLAMP_CHARS
  return (
    <>
      <p
        className={`sa-step-node-summary ${foldable && !open ? 'clamped' : ''}`}
        title={open ? undefined : text}
      >
        {open ? text : clip(text)}
      </p>
      {foldable && (
        <button className="sa-text-btn sa-step-more" onClick={() => setOpen(value => !value)} aria-expanded={open}>
          {open ? '收起' : '展开全文'}
        </button>
      )}
    </>
  )
}

/** 阶段轨道：6 段固定顺序，点一段就地展开该阶段节点，不再单列纵向长树。 */
function StageRail({ segments, passed, total, onOpen, onSelect }: {
  segments: StageSegment[]
  passed: number
  total: number
  onOpen: (node: WorkflowNode) => void
  onSelect: () => void
}) {
  const current = segments.find(segment => segment.current)
  const [openStage, setOpenStage] = useState<StageName | 'none' | undefined>(undefined)
  const activeKey = openStage === 'none' ? undefined : openStage ?? current?.stage
  const detail = segments.find(segment => segment.stage === activeKey)
  const visibleNodes = detail ? activeNodes(detail.nodes) : []

  return (
    <div className="sa-steps">
      <p
        className="sa-sr-only"
        role="progressbar"
        aria-label="阶段进度"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={passed}
      />
      <ol className="sa-step-bar" aria-label="阶段轨道">
        {segments.map(segment => {
          const active = segment.stage === activeKey
          return (
            <li key={segment.stage} className={`sa-step ${segment.state} ${segment.current ? 'current' : ''} ${active ? 'open' : ''}`}>
              <button
                type="button"
                onClick={() => setOpenStage(active ? 'none' : segment.stage)}
                aria-expanded={active}
                title={`${segment.label} · ${segment.stateLabel}${segment.summary ? ` · ${segment.summary}` : ''}`}
              >
                <span className="sa-step-mark" aria-hidden />
                <span className="sa-step-label">{segment.label}</span>
                <span className="sa-step-state">{segment.stateLabel}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {detail && (
        <div className="sa-step-detail">
          <header className="sa-step-detail-head">
            <strong>{detail.label}阶段 · {detail.stateLabel}</strong>
            {detail.summary && <span>{detail.summary}</span>}
          </header>
          {visibleNodes.length === 0 && <p className="sa-muted">这个阶段还没有执行记录。</p>}
          {visibleNodes.map(node => (
            <div className="sa-step-node" key={node.nodeId}>
              <div className="sa-step-node-head">
                <span className={`sa-dot ${statusClass(node.status)}`} />
                <strong>{node.roleLabel}</strong>
                <span>{node.imported ? '历史导入' : NODE_STATUS_LABEL[node.status] ?? node.status}</span>
                {node.attempt ? <span>第 {node.attempt} 次</span> : null}
                {node.metrics ? <span>{node.metrics.messages} 消息 · {node.metrics.toolCalls} 工具 · {duration(node.metrics.durationMs)}</span> : null}
              </div>
              {node.summary && <NodeSummary text={node.summary} />}
              {node.artifacts.length > 0 && (
                <div className="sa-step-chips">
                  {node.artifacts.map(artifact => (
                    <span key={`${artifact.kind}:${artifact.id}`} className="sa-chip" title={`${artifact.kind} · ${artifact.id}`}>
                      {KIND_LABEL[artifact.kind] ?? artifact.kind} · {artifact.title || artifact.id}
                    </span>
                  ))}
                </div>
              )}
              <div className="sa-step-actions">
                {node.canOpenSession && node.sessionId && <button className="sa-text-btn" onClick={() => onOpen(node)}>打开会话</button>}
                <button className="sa-text-btn" onClick={onSelect}>任务详情</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const GUIDE_KEY = 'dsh.superagent.board.guide.v1'

/** 首次进入面板的三步引导条，可关闭；文案不替用户拍阶段。 */
function BoardGuide({ onOpenSession, onCompose }: { onOpenSession: () => void; onCompose: () => void }) {
  const [hidden, setHidden] = useState<boolean>(() => {
    try { return window.localStorage.getItem(GUIDE_KEY) === 'hidden' } catch { return false }
  })
  const [copied, setCopied] = useState('')
  if (hidden) {
    return (
      <p className="sa-guide-line">
        <span>说目标 → 主控建单 → 你验收</span>
        <button className="sa-text-btn" onClick={() => setHidden(false)}>展开引导</button>
      </p>
    )
  }

  const dismiss = (): void => {
    setHidden(true)
    try { window.localStorage.setItem(GUIDE_KEY, 'hidden') } catch { /* 隐私模式忽略 */ }
  }

  const templates = [
    { label: '写一条需求', text: '', compose: true },
    { label: '修一个缺陷', text: '帮我修一个缺陷：现象是…，期望是…，复现步骤…', compose: false },
    { label: '跑一轮验收', text: '帮我跑一轮验收：范围是…，重点是…', compose: false },
  ]

  const use = (text: string): void => {
    void navigator.clipboard?.writeText(text).then(
      () => setCopied('模板已复制，粘贴到主控会话即可'),
      () => setCopied('打开主控会话后按模板描述'),
    ).catch(() => setCopied('打开主控会话后按模板描述'))
    onOpenSession()
  }

  return (
    <section className="sa-guide" aria-label="使用引导">
      <ol className="sa-guide-steps">
        <li><strong>说目标</strong><span>在主控会话里描述问题、记录或需求</span></li>
        <li><strong>主控建单</strong><span>它判断直接回答、建单，还是拆成多任务</span></li>
        <li><strong>你验收</strong><span>阶段交付后你在轨道里就地验收</span></li>
      </ol>
      <div className="sa-guide-foot">
        <div className="sa-templates">
          {templates.map(template => (
            <button
              key={template.label}
              className={`sa-template ${template.compose ? 'primary' : ''}`}
              onClick={() => template.compose ? onCompose() : use(template.text)}
              title={template.compose ? '在弹窗里收集模块、目标、验收标准和引用上下文' : template.text}
            >
              {template.label}
            </button>
          ))}
        </div>
        {copied && <span className="sa-guide-copied">{copied}</span>}
        <button className="sa-text-btn" onClick={dismiss}>不再提示</button>
      </div>
    </section>
  )
}

function TaskList({ tasks, selected, onSelect }: {
  tasks: TaskWorkflow[]
  selected: string
  onSelect: (task: TaskWorkflow) => void
}) {
  const [query, setQuery] = useState('')
  const [doneOpen, setDoneOpen] = useState(false)
  const groups = visibleTaskGroups(tasks, query)
  const matchedCount = groups.reduce((sum, group) => sum + group.items.length, 0)

  return (
    <div className="sa-tasklist-wrap">
      <label className="sa-search">
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="搜索任务"
          aria-label="搜索任务"
        />
      </label>
      <nav className="sa-tasklist" aria-label="任务列表">
        {groups.map(group => {
          if (group.items.length === 0) return null
          // 已完成默认折叠，避免历史任务把待办挤下去。
          const collapsed = group.key === 'done' && !doneOpen
          return (
            <section className={`sa-taskgroup ${collapsed ? 'collapsed' : ''}`} key={group.key}>
              <header>
                {group.key === 'done' ? (
                  <button className="sa-group-toggle" onClick={() => setDoneOpen(open => !open)} aria-expanded={doneOpen}>
                    <h4>{group.label}</h4>
                    <span>{group.items.length}</span>
                    <em>{doneOpen ? '收起' : '展开'}</em>
                  </button>
                ) : (
                  <><h4>{group.label}</h4><span>{group.items.length}</span></>
                )}
              </header>
              {!collapsed && group.items.map(task => {
                const card = taskCardView(task)
                return (
                  <button
                    key={card.ticketId}
                    className={`sa-taskcard ${card.ticketId === selected ? 'selected' : ''}`}
                    data-status={group.key}
                    aria-current={card.ticketId === selected ? 'true' : undefined}
                    onClick={() => onSelect(task)}
                    title={`${card.ticketId} · ${card.title}`}
                  >
                    <span className={`sa-taskrail ${statusClass(task.ticket.status)}`} />
                    <span className="sa-taskcard-main">
                      <strong>{card.title}</strong>
                      <span className="sa-taskcard-sub">
                        <span className="sa-type-tag">{card.type}</span>
                        <time>{card.updated}</time>
                      </span>
                      {(card.action || card.stage) && (
                        <span className="sa-taskcard-next">
                          {card.action && <span className="sa-taskcard-action">{card.action}</span>}
                          {card.stage && <em>{card.stage}</em>}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </section>
          )
        })}
        {matchedCount === 0 && (
          <p className="sa-muted sa-tasklist-empty">
            {tasks.length === 0 ? '还没有任务' : `没有匹配「${query.trim()}」的任务`}
          </p>
        )}
      </nav>
    </div>
  )
}

function AutonomySwitch({ autonomy, onToggle }: { autonomy: Autonomy; onToggle: () => void }) {
  const auto = autonomy === 'auto'
  return (
    <button className={`sa-autonomy ${auto ? 'auto' : ''}`} onClick={onToggle} aria-pressed={auto} title={auto ? '关闭后每步等待你验收' : '打开后 Agent 自动验收并推进'}>
      <span className="sa-switch"><span className="sa-knob" /></span>
      <span>
        <strong>{auto ? '自动执行' : '需要我审核'}</strong>
        <em>{auto ? '验收通过自动推进，高风险仍停下' : '每个阶段完成后等待验收'}</em>
      </span>
    </button>
  )
}

type PolicyFlag = {
  [K in keyof ProjectPolicy]: ProjectPolicy[K] extends boolean ? K : never
}[keyof ProjectPolicy]
type PolicyNumber = {
  [K in keyof ProjectPolicy]: ProjectPolicy[K] extends number ? K : never
}[keyof ProjectPolicy]

const POLICY_FLAGS: { key: PolicyFlag; label: string; hint: string }[] = [
  { key: 'autoRequirementReview', label: '需求自动审核', hint: '需求阶段派给需求审核 Agent，不通过自动返工' },
  { key: 'autoCodeReview', label: '代码自动审核', hint: '开发阶段完成后派给代码审核 Agent 审核当前 Commit' },
  { key: 'autoTesting', label: '自动测试', hint: '开发与审核完成后自动进入测试阶段' },
  { key: 'autoRetry', label: '失败自动重试', hint: '执行方失败时自动换会话重试，达到上限才停' },
  { key: 'autoCommit', label: '自动提交', hint: '任务分支内自动提交，不推送' },
  { key: 'autoPush', label: '自动推送', hint: '默认关闭；打开后自动推送任务分支' },
  { key: 'autoMerge', label: '自动合并', hint: '默认关闭；合并仍需人工审批' },
  { key: 'requireRequirementConfirmation', label: '需求需人工确认', hint: '需求审核通过后仍等待人工确认再开发' },
  { key: 'requireFinalAcceptance', label: '交付需人工验收', hint: '所有阶段完成后等待人工最终验收' },
]

const POLICY_NUMBERS: { key: PolicyNumber; label: string; min: number; max: number }[] = [
  { key: 'maxAttempts', label: '执行重试上限', min: 1, max: 20 },
  { key: 'maxReviewRetries', label: '审核返工上限', min: 1, max: 20 },
  { key: 'maxTestRetries', label: '测试重试上限', min: 1, max: 20 },
  { key: 'timeoutMinutes', label: '会话超时（分钟）', min: 1, max: 20 },
]

const AUTONOMY_OPTIONS: { value: Autonomy; label: string; hint: string }[] = [
  { value: 'manual', label: '手动', hint: '每一步都由你发起' },
  { value: 'confirm', label: '确认', hint: 'Agent 自动推进，关键节点等你确认' },
  { value: 'auto', label: '自动', hint: '验收通过自动进入下一步' },
]

function PolicyDialog({ policy, onSave, onClose }: {
  policy?: ProjectPolicy
  onSave: (patch: Partial<ProjectPolicy>) => Promise<boolean>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Partial<ProjectPolicy>>(policy ?? {})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => { setDraft(policy ?? {}) }, [policy])

  const patchFlag = (key: PolicyFlag, value: boolean): void => { setDraft(prev => ({ ...prev, [key]: value })) }
  const patchNumber = (key: PolicyNumber, value: number): void => { setDraft(prev => ({ ...prev, [key]: value })) }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(undefined)
    const ok = await onSave(draft)
    setSaving(false)
    if (ok) onClose()
    else setError('保存失败，请检查策略取值后重试')
  }

  return (
    <div className="sa-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="sa-modal sa-policy" role="dialog" aria-modal="true" aria-label="项目策略" onMouseDown={event => event.stopPropagation()}>
        <button className="sa-modal-close" onClick={onClose} aria-label="关闭">×</button>
        <h3>项目策略</h3>
        <p className="sa-muted">策略只影响这个项目的新任务；已在执行的任务会同步自主模式与重试上限。</p>
        {!policy && <p className="sa-muted">还没有读取到项目策略，保存后会按默认值写入。</p>}

        <section>
          <h4>自主模式</h4>
          <div className="sa-policy-options">
            {AUTONOMY_OPTIONS.map(option => (
              <label key={option.value} className={`sa-policy-option ${(draft.autonomy ?? policy?.autonomy) === option.value ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="sa-policy-autonomy"
                  checked={(draft.autonomy ?? policy?.autonomy) === option.value}
                  onChange={() => setDraft(prev => ({ ...prev, autonomy: option.value }))}
                />
                <span><strong>{option.label}</strong><em>{option.hint}</em></span>
              </label>
            ))}
          </div>
        </section>

        <section>
          <h4>自动化开关</h4>
          <div className="sa-policy-flags">
            {POLICY_FLAGS.map(item => {
              const value = draft[item.key] ?? policy?.[item.key] ?? false
              return (
                <label key={item.key} className="sa-policy-flag">
                  <input type="checkbox" checked={value} onChange={event => patchFlag(item.key, event.target.checked)} />
                  <span><strong>{item.label}</strong><em>{item.hint}</em></span>
                </label>
              )
            })}
          </div>
        </section>

        <section>
          <h4>上限</h4>
          <div className="sa-policy-numbers">
            {POLICY_NUMBERS.map(item => (
              <label key={item.key} className="sa-policy-number">
                <span>{item.label}</span>
                <input
                  className="sa-input"
                  type="number"
                  min={item.min}
                  max={item.max}
                  value={draft[item.key] ?? policy?.[item.key] ?? item.min}
                  onChange={event => patchNumber(item.key, Number(event.target.value))}
                />
              </label>
            ))}
          </div>
        </section>

        {error && <p className="sa-app-error">{error}</p>}
        <div className="sa-modal-foot">
          <button className="sa-btn" onClick={onClose} disabled={saving}>取消</button>
          <button className="sa-btn primary" onClick={() => void save()} disabled={saving}>{saving ? '保存中…' : '保存策略'}</button>
        </div>
      </div>
    </div>
  )
}

/**
 * 执行操作条：主推进按钮默认放进协作图里「下一步」那张卡片，
 * 图收起或图上没有可点的下一步时，这里顶上主按钮兜底，避免入口消失。
 * 其余动作（补充上下文 / 看执行会话 / 完整记录）始终留在这里。
 */
export function TaskActions({ task, act, hidePrimary, onLocate, onProvide, onOpenConversation, onOpenRecord }: {
  task: TaskWorkflow
  act: (action: NextAction['kind']) => void
  hidePrimary?: boolean
  onLocate?: () => void
  onProvide: () => void
  onOpenConversation: () => void
  onOpenRecord: () => void
}) {
  const waiting = task.nextAction.kind === 'none' || task.nextAction.kind === 'wait'
  return (
    <div className="sa-trace-actions">
      <div className="sa-next-main">
        <p className="sa-kicker">下一步</p>
        <strong>{task.nextAction.label}</strong>
        {hidePrimary && (
          <button type="button" className="sa-next-where" onClick={onLocate}>在上方协作图里点这一步的卡片执行 ▶</button>
        )}
      </div>
      <div className="sa-next-actions">
        {!hidePrimary && (
          <button
            className={`sa-btn ${waiting ? '' : 'primary'}`}
            disabled={waiting}
            onClick={() => act(task.nextAction.kind)}
          >
            {task.nextAction.label}
          </button>
        )}
        {['BLOCKED', 'FAILED'].includes(task.ticket.status) && (
          <button className="sa-btn" onClick={onProvide}>补充上下文</button>
        )}
        <button className="sa-btn" onClick={onOpenConversation}>看执行会话</button>
        <button className="sa-text-btn" onClick={onOpenRecord}>完整记录</button>
      </div>
      <p className="sa-next-hint">{task.nextAction.detail ?? advanceHint(task)}</p>
    </div>
  )
}

function ContextStrip({ task, onProvide, onRefresh }: {
  task: TaskWorkflow
  onProvide: () => void
  onRefresh: () => void
}) {
  const context = task.context
  if (context.status === 'missing') {
    return (
      <section className="sa-context missing">
        <div>
          <strong>缺少上下文，无法继续</strong>
          <p>{context.missing.join('；') || '当前阶段需要已有需求或方案。'}</p>
        </div>
        <button className="sa-btn small primary" onClick={onProvide}>补充上下文</button>
      </section>
    )
  }
  if (context.status === 'stale') {
    return (
      <section className="sa-context stale">
        <div>
          <strong>上下文已过期</strong>
          <p>{context.stale.join('；')}</p>
        </div>
        <button className="sa-btn small" onClick={onRefresh}>重新导入并继续</button>
      </section>
    )
  }
  return (
    <section className="sa-context complete">
      <span className="sa-dot ok" />
      <span>上下文完整</span>
      {context.origin && <em>{KIND_LABEL[context.origin.kind] ?? context.origin.kind} · {context.origin.title}</em>}
      {context.importedStages.length > 0 && (
        <em title={context.importedStages.map(item => `${STAGE_LABEL[item.stage]}：${item.source.title}`).join('\n')}>
          已导入 {context.importedStages.length} 个阶段 · {context.importedStages.map(item => STAGE_LABEL[item.stage]).join('、')}
        </em>
      )}
      <button className="sa-text-btn" onClick={onProvide}>调整</button>
    </section>
  )
}

/** 下一步要做、但还没开始的阶段节点：图上要留一张可点的卡片，而不是只有一句「未开始」。 */
export function nextStageNode(task: TaskWorkflow): WorkflowNode | undefined {
  const kind = task.nextAction.kind
  if (kind === 'none' || kind === 'wait') return undefined
  return task.nodes.find(node => node.kind !== 'orchestrator'
    && !node.imported
    && node.stage === task.currentStage
    && !['PASSED', 'CANCELLED'].includes(node.status))
}

/** 卡片主按钮写动作而不是状态词：点之前就知道会发生什么。 */
function ctaLabel(task: TaskWorkflow): string {
  switch (task.nextAction.kind) {
    case 'review':
    case 'approve': return '去验收'
    case 'retry': return '重试'
    case 'provide-context': return '补充上下文'
    default: return task.nextAction.label
  }
}

export function WorkflowTree({ task, onOpen, onSelect, onAct, onProvide }: {
  task: TaskWorkflow
  onOpen: (node: WorkflowNode) => void
  onSelect: () => void
  onAct: (action: NextAction['kind']) => void
  onProvide: () => void
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const root = task.nodes.find(node => node.kind === 'orchestrator')
  const members = task.nodes.filter(node => node.kind !== 'orchestrator')
  const next = nextStageNode(task)
  // 没有执行记录的阶段默认不画：图只回答「谁真的在做、做到哪」，阶段计划由上面的步骤条表达。
  // 例外是下一步：把它画成一张「未开始」卡片，用户才能在图上直接开始这一步。
  const executed = members.filter(node => node.imported
    || Boolean(node.sessionId)
    || ['IN_PROGRESS', 'RUNNING', 'REVIEW', 'BLOCKED', 'FAILED', 'PASSED', 'COMPLETED'].includes(node.status)
    || (node.attempt ?? 0) > 0
    || (node.metrics?.messages ?? 0) > 0)
  const visible = next && !executed.includes(next)
    ? members.filter(node => executed.includes(node) || node === next)
    : executed
  const hiddenCount = members.length - visible.length
  const runNext = (): void => {
    if (acting) return
    const kind = task.nextAction.kind
    // 只看不写的动作（验收、补充上下文）只是打开面板，不必进 pending。
    if (kind === 'provide-context') { onProvide(); return }
    if (kind === 'review' || kind === 'approve') { onAct(kind); return }
    setActing(true)
    onAct(kind)
  }
  useEffect(() => { setActing(false) }, [task.ticket.status, task.ticket.updatedAt, task.nextAction.kind])
  const [containerWidth, setContainerWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const next = entries[0]?.contentRect.width ?? 0
      setContainerWidth(current => (Math.abs(current - next) > 1 ? next : current))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const GAP = 14
  const PAD = 16
  const MEMBER_TOP = 218
  const available = containerWidth > 0 ? containerWidth : 560
  const CARD_W = Math.max(
    148,
    Math.min(196, Math.floor((available - PAD * 2 - GAP * Math.max(0, visible.length - 1)) / Math.max(1, visible.length))),
  )
  const MAIN_W = Math.min(320, Math.max(240, available - PAD * 2))
  const rowWidth = Math.max(0, visible.length * (CARD_W + GAP) - GAP)
  const canvasWidth = Math.max(available, PAD * 2 + rowWidth)
  // 成员行以画布中线为轴居中：少节点时不会全挤在左侧，多节点时两侧留白相等。
  const rowLeft = Math.max(PAD, Math.round((canvasWidth - rowWidth) / 2))
  const mainBottom = 24 + 126
  const expanded = expandedId !== null

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2)
  }, [task.ticket.ticketId, visible.length, containerWidth])

  return (
    <div className="sa-graph" ref={scrollRef} aria-label="Agent 协作关系图">
      <div className={`sa-graph-canvas ${expanded ? 'expanded' : ''}`} style={{ width: canvasWidth }}>
        {visible.length > 0 && (
          <svg className="sa-graph-edges" width={canvasWidth} height={expanded ? 680 : 560} aria-hidden>
            <defs>
              <marker id="sa-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#4a90e2" />
              </marker>
              <marker id="sa-arrow-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#b0b8c4" />
              </marker>
            </defs>
            {visible.map((node, index) => {
              const targetX = rowLeft + index * (CARD_W + GAP) + CARD_W / 2
              const pendingNext = next === node
              const archived = node.imported || node.status === 'CANCELLED' || pendingNext
              const color = archived ? '#b0b8c4' : '#4a90e2'
              return (
                <path
                  key={`edge:${node.nodeId}`}
                  d={`M ${canvasWidth / 2} ${mainBottom} C ${canvasWidth / 2} ${mainBottom + 72}, ${targetX} ${MEMBER_TOP - 72}, ${targetX} ${MEMBER_TOP}`}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                  markerEnd={archived ? 'url(#sa-arrow-gray)' : 'url(#sa-arrow-blue)'}
                />
              )
            })}
          </svg>
        )}
        {root && (
          <article
            className={`sa-node-main ${statusClass(root.status)}`}
            style={{ left: (canvasWidth - MAIN_W) / 2, top: 24, width: MAIN_W }}
          >
            <header>
              <span className="sa-role orchestrator">{root.roleLabel || '主控 Agent'}</span>
              <span className="sa-node-kind">调度与管理</span>
            </header>
            <p className="sa-node-title">{root.title || '主控 Agent'}</p>
            <p className="sa-node-sub">{task.flowLabel} · {task.currentStageLabel} · {task.progress.passed}/{task.progress.total} 步</p>
            <div className={`sa-wf-bar ${statusClass(root.status)}`}>
              <span className={`sa-dot ${statusClass(root.status)}`} />
              <span className="sa-wf-bar-state">{NODE_STATUS_LABEL[root.status] ?? '运行中'}</span>
              {root.metrics && <span className="sa-wf-bar-activity">{root.metrics.messages} 消息 · {root.metrics.toolCalls} 工具</span>}
            </div>
          </article>
        )}
        {visible.map((node, index) => {
          const status = statusClass(node.status)
          const pendingNext = next === node
          const current = !pendingNext && !node.imported && node.stage === task.currentStage && node.status !== 'PASSED'
          const stateText = node.imported ? '历史导入' : NODE_STATUS_LABEL[node.status] ?? node.status
          const activity = node.metrics
            ? `${node.metrics.messages} 消息 · ${node.metrics.toolCalls} 工具`
            : node.agentName ?? ''
          const open = expandedId === node.nodeId
          const archived = node.imported || node.status === 'CANCELLED'
          const retry = !archived && (node.attempt ?? 0) > 1
          const edge = task.edges.find(item => item.to === node.nodeId && item.kind !== 'report')
          // 连线标签写动作短语，不写「分派/汇报」两个字让人猜是谁对谁。
          const linkLabel = pendingNext
            ? '下一步'
            : archived
              ? '导入'
              : retry
                ? `第 ${node.attempt} 次重试`
                : edge
                  ? `分派给 ${node.roleLabel}`
                  : '汇报'
          return (
            <React.Fragment key={node.nodeId}>
              {linkLabel && (
                <span
                  className={`sa-graph-edge-label ${archived ? 'archived' : retry ? 'retry' : ''} ${pendingNext ? 'next' : ''}`}
                  style={{ left: rowLeft + index * (CARD_W + GAP) + CARD_W / 2, top: MEMBER_TOP - 44 }}
                >
                  {linkLabel}
                </span>
              )}
              <article
                className={`sa-node ${status} ${archived ? 'archived' : ''} ${current ? 'current' : ''} ${pendingNext ? 'next' : ''} ${open ? 'expanded' : ''}`}
                style={{ left: rowLeft + index * (CARD_W + GAP), top: MEMBER_TOP, width: CARD_W }}
              >
                <header>
                  <button
                    type="button"
                    className="sa-node-toggle"
                    aria-expanded={open}
                    aria-controls={`sa-node-detail-${node.nodeId}`}
                    onClick={() => setExpandedId(open ? null : node.nodeId)}
                  >
                    <span className={`sa-role ${node.role}`}>{node.roleLabel}</span>
                    <span className="sa-node-step">{node.imported ? '导' : index + 1}</span>
                    <span className="sa-node-caret">{open ? '▴' : '▾'}</span>
                  </button>
                </header>
                <p className="sa-node-title" title={node.title}>{node.title || node.roleLabel}</p>
                <p className="sa-node-sub">{node.summary || (node.imported ? '已导入历史上下文。' : pendingNext ? '这一步还没开始。' : '执行中。')}</p>
                {pendingNext && (
                  <div className="sa-node-cta">
                    <button className="sa-btn primary" onClick={runNext} disabled={acting} title={task.nextAction.detail ?? undefined}>
                      {acting ? '处理中…' : ctaLabel(task)}
                    </button>
                  </div>
                )}
                {open && (
                  <div className="sa-node-detail" id={`sa-node-detail-${node.nodeId}`}>
                    {node.attempt ? <div>第 {node.attempt} 次执行</div> : null}
                    {node.metrics ? <div>{node.metrics.messages} 条消息 · {node.metrics.toolCalls} 次工具 · {duration(node.metrics.durationMs)}</div> : null}
                    {node.artifacts.map(artifact => (
                      <span key={`${artifact.kind}:${artifact.id}`} className="sa-chip">
                        {KIND_LABEL[artifact.kind] ?? artifact.kind} · {artifact.title || artifact.id}
                      </span>
                    ))}
                    <div className="sa-node-actions">
                      {node.canOpenSession && node.sessionId && <button className="sa-text-btn" onClick={() => onOpen(node)}>打开会话</button>}
                      {current && <button className="sa-text-btn" onClick={onSelect}>任务详情</button>}
                    </div>
                  </div>
                )}
                <div className={`sa-wf-bar ${status}`}>
                  <span className={`sa-dot ${status}`} />
                  <span className="sa-wf-bar-state">{stateText}</span>
                  {activity && <span className="sa-wf-bar-activity" title={activity}>{activity}</span>}
                </div>
              </article>
            </React.Fragment>
          )
        })}
        {visible.length === 0 && (
          <div className="sa-graph-empty">
            <strong>还没有 Agent 执行记录</strong>
            <span>启动任务后，这里显示主控与实际执行节点的协作关系，下一步会作为一张可点的卡片出现。</span>
          </div>
        )}
        <div className="sa-graph-hint">
          {hiddenCount > 0 ? `已隐藏 ${hiddenCount} 个后续阶段 · ` : ''}
          已执行的 Agent + 下一步卡片 · 并行分支以主控为中轴左右对称
          {visible.length > 3 ? ' · 横向滚动查看' : ''}
        </div>
      </div>
    </div>
  )
}

function ContextDrawer({ store, task, onClose }: {
  store: SuperagentStore
  task: TaskWorkflow
  onClose: () => void
}) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const [tab, setTab] = useState<'asset' | 'text'>('asset')
  const [picked, setPicked] = useState<WorkbenchContextItem>()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { void store.loadContext(true) }, [store])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const items = snap.contextItems ?? []
  const submit = async (): Promise<void> => {
    if (busy) return
    let input: AttachContextInput | undefined
    if (tab === 'text') {
      if (!body.trim()) return
      input = {
        ticketId: task.ticket.ticketId,
        source: { kind: 'text', id: `text-${Date.now().toString(36)}`, title: title.trim() || '粘贴的上下文' },
        text: body.trim(),
        summary: body.trim().slice(0, 480),
      }
    } else if (picked) {
      input = {
        ticketId: task.ticket.ticketId,
        source: {
          kind: picked.kind, id: picked.id, title: picked.title, moduleId: picked.moduleId,
          revision: picked.revision, updatedAt: picked.updatedAt,
        },
        summary: picked.summary,
      }
    }
    if (!input) return
    setBusy(true)
    const ok = await store.attachContext(input)
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <div className="sa-drawer-backdrop" role="presentation" onMouseDown={onClose}>
      <aside className="sa-drawer" role="dialog" aria-modal="true" aria-label="补充上下文" onMouseDown={event => event.stopPropagation()}>
        <header>
          <div>
            <p className="sa-kicker">{task.ticket.ticketId}</p>
            <h3>补充上下文</h3>
          </div>
          <button className="sa-modal-close" onClick={onClose} aria-label="关闭">×</button>
        </header>
        <p className="sa-sub">
          {task.context.status === 'complete'
            ? '当前上下文已完整。如需更正来源或补充说明，可继续追加。'
            : `缺少：${task.context.missing.join('；') || '当前阶段需要上下文'}`}
        </p>

        <nav className="sa-tabs">
          <button className={tab === 'asset' ? 'active' : ''} onClick={() => setTab('asset')}>已有资产</button>
          <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')}>粘贴文本</button>
        </nav>

        {tab === 'asset' && (
          <div className="sa-drawer-list">
            {snap.contextLoading && <p className="sa-muted">读取工作台资产…</p>}
            {!snap.contextLoading && items.length === 0 && <p className="sa-muted">工作台没有可导入的需求或方案。</p>}
            {items.map(item => (
              <button
                key={`${item.kind}:${item.id}`}
                className={`sa-drawer-item ${picked?.id === item.id && picked.kind === item.kind ? 'selected' : ''}`}
                onClick={() => setPicked(item)}
              >
                <span className="sa-chip">{KIND_LABEL[item.kind] ?? item.kind}</span>
                <strong>{item.title}</strong>
                <em>{item.id}{item.updatedAt ? ` · ${time(item.updatedAt)}` : ''}</em>
                <p>{item.summary}</p>
              </button>
            ))}
          </div>
        )}

        {tab === 'text' && (
          <div className="sa-drawer-text">
            <label className="sa-field"><span>标题</span><input value={title} onChange={event => setTitle(event.target.value)} placeholder="例如：需求补充说明" /></label>
            <label className="sa-field"><span>正文</span><textarea rows={7} value={body} onChange={event => setBody(event.target.value)} placeholder="粘贴需求、方案、会议记录或约束条件" /></label>
          </div>
        )}

        {task.context.importedStages.length > 0 && (
          <section className="sa-drawer-history">
            <h4>已导入的历史步骤</h4>
            {task.context.importedStages.map(item => (
              <p key={`${item.stage}:${item.source.kind}:${item.source.id}`}>
                <span className="sa-chip">{STAGE_LABEL[item.stage]}</span> {item.source.title}
              </p>
            ))}
          </section>
        )}

        <footer>
          <button className="sa-btn" onClick={onClose}>取消</button>
          <button className="sa-btn primary" disabled={busy || (tab === 'asset' ? !picked : !body.trim())} onClick={() => void submit()}>
            {busy ? '补充中…' : task.context.status === 'complete' ? '保存上下文' : '补充并继续'}
          </button>
        </footer>
      </aside>
    </div>
  )
}
