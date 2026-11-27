import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Bot, ListTodo, PlayCircle, RefreshCw } from 'lucide-react'
import { Card, Loading, Status, formatTime, type ModuleProps } from '../ui.js'
import type { SuperagentTaskCard } from '../agent.js'

type ProjectAssetSection = 'requirements' | 'proposals' | 'defects' | 'feedback'

/** 跳转到项目专业资产前，先确保工作台全局上下文已切换到 Ticket 所属项目。 */
export async function openProjectArtifact(
  store: Pick<ModuleProps['store'], 'selectProject' | 'getSnapshot' | 'setViewFilter'>,
  navigate: ModuleProps['navigate'],
  projectId: string,
  section: ProjectAssetSection,
  artifactId: string,
): Promise<boolean> {
  if (!projectId || !artifactId) return false
  await store.selectProject(projectId)
  const snapshot = store.getSnapshot()
  if (snapshot.filters.projectId !== projectId || snapshot.project?.project.id !== projectId) return false
  store.setViewFilter(section, { query: artifactId })
  navigate(section)
  return true
}

/** 项目辅助区：只展示该项目的 SuperAgent Ticket 与工作台执行记录，不再创建第二条 Agent 工作流。 */
export function ProjectWork({ store, state, navigate, services, projectId }: Pick<ModuleProps, 'store' | 'state' | 'navigate' | 'services'> & { projectId: string }) {
  const projectName = state.workspace?.projects.find(project => project.id === projectId)?.name || projectId
  const [taskCards, setTaskCards] = useState<SuperagentTaskCard[]>()
  const [taskProjectId, setTaskProjectId] = useState('')
  const [taskError, setTaskError] = useState('')
  const [actionError, setActionError] = useState('')
  const [taskLoading, setTaskLoading] = useState(true)
  const [taskRefreshing, setTaskRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const taskRequest = useRef(0)
  const supervised = services?.superagentProject
  const tasks = state.tasks

  useEffect(() => {
    if (!store.getSnapshot().tasks) void store.loadTasks(true)
  }, [store])

  const loadTaskCards = useCallback(async (refresh = false): Promise<void> => {
    if (!supervised || !projectId) {
      setTaskCards(undefined)
      setTaskProjectId('')
      setTaskLoading(false)
      setTaskRefreshing(false)
      setTaskError('')
      return
    }
    const request = ++taskRequest.current
    setTaskError('')
    setTaskLoading(!refresh)
    setTaskRefreshing(refresh)
    try {
      const rows = await supervised.list(projectId)
      if (request === taskRequest.current) {
        setTaskCards(rows)
        setTaskProjectId(projectId)
        setTaskError('')
      }
    } catch (error) {
      if (request === taskRequest.current) setTaskError(error instanceof Error ? error.message : String(error))
    } finally {
      if (request === taskRequest.current) {
        setTaskLoading(false)
        setTaskRefreshing(false)
      }
    }
  }, [supervised, projectId])

  useEffect(() => {
    setTaskCards(undefined)
    setTaskProjectId('')
    setTaskError('')
    if (!supervised || !projectId) {
      setTaskLoading(false)
      setTaskRefreshing(false)
      return
    }
    void loadTaskCards()
    return () => { taskRequest.current += 1 }
  }, [loadTaskCards, supervised, projectId])

  // 只允许当前 projectId 对应的响应进入视图，切换项目期间不会闪现上个项目的数据。
  const visibleTaskCards = taskProjectId === projectId ? taskCards : undefined
  const firstOpenTask = visibleTaskCards?.find(item => item.open) ?? visibleTaskCards?.[0]

  const openTicket = (ticketId: string): void => {
    if (!supervised) return
    setBusy(true)
    setActionError('')
    supervised.open(projectId, ticketId)
      .catch((error: unknown) => setActionError(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false))
  }

  // 优先打开 Agent Center 项目画布并定位第一个可推进 Ticket；不可用时回退到项目主控看板。
  const openBoard = (): void => {
    if (!firstOpenTask) {
      setActionError('本项目还没有任务单；创建并交给主控一条 Work 后，再打开项目看板。')
      return
    }
    if (services?.agentCenter) {
      store.openAgentCenter(projectId, firstOpenTask.ticketId)
      navigate('agent-center')
      return
    }
    if (!supervised) {
      setActionError('未安装智能任务编排插件，无法打开项目看板。')
      return
    }
    setBusy(true)
    setActionError('')
    supervised.open(projectId, firstOpenTask.ticketId)
      .catch((error: unknown) => setActionError(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false))
  }

  /** 项目资产跳转需要同步全局项目上下文，避免从本地项目选择器跳到错误项目。 */
  const openProjectAsset = async (section: ProjectAssetSection, id: string): Promise<void> => {
    if (!id || busy) return
    setBusy(true)
    setActionError('')
    try {
      const opened = await openProjectArtifact(store, navigate, projectId, section, id)
      if (!opened) setActionError(`无法切换到项目「${projectName}」，未打开该成果。请检查项目是否仍可访问。`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  /** 任务单的成果链接：只做页面跳转与筛选，不复制资产正文。 */
  const openArtifact = (kind: string, id: string): void => {
    if (!id) return
    if (kind === 'requirement') { void openProjectAsset('requirements', id); return }
    if (kind === 'proposal') { void openProjectAsset('proposals', id); return }
    if (kind === 'defect') { void openProjectAsset('defects', id); return }
    if (kind === 'feedback') { void openProjectAsset('feedback', id); return }
    if (kind === 'work') { store.setViewFilter('work-center', { query: id }); navigate('work-center'); return }
    if (kind === 'run') navigate('records')
  }

  // 执行记录 API 是工作区级列表；保留其全局口径，不伪装成项目专属数据。
  const recent = (tasks ?? []).slice(0, 10)

  return <div className="twb-project-workbench">
    <Card
      label="任务单"
      title={`${projectName} · 任务单`}
      icon={<ListTodo size={18} />}
      hint="这里展示当前项目的 SuperAgent Ticket。正式工作从上方统一创建为 Work，再由 Work 主控制定计划与生成 Ticket。"
      actions={supervised ? <div className="twb-inline-actions">
        <button disabled={taskLoading || taskRefreshing} aria-busy={taskRefreshing || undefined} onClick={() => { void loadTaskCards(true) }}>
          <RefreshCw size={14} className={taskRefreshing ? 'twb-spin' : ''} />{taskRefreshing ? '正在刷新…' : '刷新任务单'}
        </button>
        <button disabled={busy || taskLoading || !firstOpenTask} title={!visibleTaskCards ? '正在读取任务单' : !visibleTaskCards.length ? '本项目还没有任务单' : undefined} onClick={openBoard}>打开项目看板</button>
      </div> : undefined}
    >
      {!supervised
        ? <p className="twb-muted">未安装智能任务编排插件：当前仅显示工作台执行记录；安装后可查看该项目的主控任务单。</p>
        : <>
          {taskError && <div className="twb-alert" role="alert">
            <strong>任务单读取失败</strong>
            <span>{taskError}</span>
            <button disabled={taskLoading || taskRefreshing} onClick={() => { void loadTaskCards() }}>重试</button>
          </div>}
          {taskLoading && !visibleTaskCards ? <Loading label="正在读取任务单…" />
            : !visibleTaskCards ? <p className="twb-muted">任务单暂不可用，请重试读取。</p>
              : !visibleTaskCards.length ? <p className="twb-muted">当前项目还没有任务单；从工作入口创建 Work 并交给主控后，会在这里看到关联 Ticket。</p>
                : <ul className="twb-task-list">{visibleTaskCards.map(item => <li key={item.ticketId}>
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
        </>}
      {actionError && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{actionError}</span><button onClick={() => setActionError('')}>关闭</button></div>}
    </Card>

    <Card label="最近执行记录" title="最近执行记录" icon={<Bot size={18} />} hint="工作台发起的 Agent 任务与测试执行记录；详细日志与证据在「Agent 中心 · 执行记录」。">
      {!tasks ? <Loading label="正在读取执行记录…" />
        : !recent.length ? <p className="twb-muted">当前工作区还没有执行记录。</p>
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
