import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Bot, Bug, CheckCircle2, FlaskConical, GitBranch, Lightbulb, Plus, RefreshCw } from 'lucide-react'
import { errorText, value } from '../api.js'
import { Hint, type ModuleProps } from '../ui.js'
import { WORK_LIST_TARGET } from '../workCenterPrefs.js'
import { compactGoalTitle } from '../workTitle.js'

import type { Work } from '../../work/model.js'
const intents = [
  { id: 'bug', title: '修 Bug', description: '定位问题、修复与回归', icon: Bug },
  { id: 'idea', title: '想法调研成需求', description: '调研、分析、形成需求草稿', icon: Lightbulb },
  { id: 'delivery', title: '需求到交付', description: '设计、研发、测试与交付', icon: GitBranch },
  { id: 'analysis', title: '只分析问题', description: '调查原因，给出判断和建议', icon: CheckCircle2 },
  { id: 'testing', title: '测试设计与执行', description: '测试点、用例、执行和分析', icon: FlaskConical },
  { id: 'impact', title: '代码变更分析', description: '影响分析、关联资产和回归范围', icon: ArrowRight },
] as const

function key(): string { return `home:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`}` }
function stateText(work: Work): string { return work.status === 'waiting_human' ? '待我决定' : work.status === 'in_progress' ? '进行中' : work.status === 'blocked' ? '已阻塞' : work.status === 'completed' ? '已完成' : work.status }

type HandoffOutcome = 'accepted' | 'unknown' | 'not-sent'

function kickoffOutcomeOf(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const outcome = (payload as { kickoffOutcome?: unknown }).kickoffOutcome
  return typeof outcome === 'string' ? outcome : undefined
}

/** 意图卡把标题变成可继续输入的目标前缀；单独导出便于测试。 */
export function intentDraft(title: string): string { return `${title}：` }

/** 从首页列表打开具体工作时，把目标 Work ID 交给 WorkCenter。 */
export function openWorkDetail(
  store: Pick<ModuleProps['store'], 'setViewFilter'>,
  navigate: ModuleProps['navigate'],
  workId: string,
): void {
  if (!workId) return
  store.setViewFilter('work-center', { query: workId })
  navigate('work-center')
}

/** 「查看全部」必须清除上次精确打开的 Work ID，避免重进页面时又跳回旧详情。 */
export function openAllWorks(
  store: Pick<ModuleProps['store'], 'setViewFilter'>,
  navigate: ModuleProps['navigate'],
): void {
  store.setViewFilter('work-center', { query: WORK_LIST_TARGET, module: '' })
  navigate('work-center')
}

type HomeProps = ModuleProps & {
  scenarioEntries?: React.ReactNode
  projectId: string
  onProjectChange: (projectId: string) => void
}

export function Home({ store, state, navigate, services, projectId, onProjectChange, scenarioEntries }: HomeProps) {
  const [goal, setGoal] = useState('')
  const [works, setWorks] = useState<Work[]>()
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [createError, setCreateError] = useState('')
  const [busy, setBusy] = useState(false)
  const [handoffRecovery, setHandoffRecovery] = useState<{ workId: string; outcome: HandoffOutcome } | undefined>(undefined)
  const [pendingHandoffWorkId, setPendingHandoffWorkId] = useState('')
  const [handoffBusy, setHandoffBusy] = useState(false)
  // 创建请求失败时保留同一个 key；目标或项目变化后再生成新的请求身份。
  const createRequest = useRef<{ signature: string; idempotencyKey: string } | undefined>(undefined)
  const listRequest = useRef(0)
  const load = async (): Promise<void> => {
    const request = ++listRequest.current
    setListLoading(true)
    try {
      const rows = await value(store.api.listWorks({ limit: 100 }))
      if (request === listRequest.current) {
        setWorks(rows)
        setListError('')
      }
    } catch (reason) {
      // 保留最近一次成功快照；列表读取失败不代表 Work 创建失败。
      if (request === listRequest.current) setListError(errorText(reason))
    } finally {
      if (request === listRequest.current) setListLoading(false)
    }
  }
  useEffect(() => {
    void load()
    return () => { listRequest.current += 1 }
  }, [])
  const active = useMemo(() => works?.filter(work => work.status === 'in_progress'), [works])
  const blocked = useMemo(() => works?.filter(work => work.status === 'blocked'), [works])
  const recent = useMemo(() => works?.filter(work => work.status === 'completed').slice(0, 5), [works])
  const handedOff = useMemo(() => works?.filter(work => work.mainControl && ['draft', 'ready', 'failed'].includes(work.status)), [works])

  const openMainControl = async (workId: string): Promise<void> => {
    setPendingHandoffWorkId(workId)
    if (!services?.superagentWorkControl) {
      setHandoffRecovery({ workId, outcome: 'not-sent' })
      return
    }
    setHandoffBusy(true)
    try {
      let outcome: string | undefined
      try {
        outcome = kickoffOutcomeOf(await services.superagentWorkControl.open(workId, { kickoff: true }))
      } catch (reason) {
        // Work 已存在：保留原 ID，区分已受理未打开、结果待核对与未发送，不能重新创建 Work。
        const rawOutcome = kickoffOutcomeOf(reason)
        setHandoffRecovery({
          workId,
          outcome: rawOutcome === 'accepted' ? 'accepted' : rawOutcome === 'unknown' ? 'unknown' : 'not-sent',
        })
        return
      }
      if (outcome && outcome !== 'accepted') {
        setHandoffRecovery({ workId, outcome: outcome === 'unknown' ? 'unknown' : 'not-sent' })
        return
      }
      setPendingHandoffWorkId('')
      setHandoffRecovery(undefined)
      await load()
      try {
        store.notify('工作已创建，主控已受理规划请求。')
      } catch {
        // 规划请求已受理，通知提示失败不应误报为未发送或创建失败。
      }
    } finally {
      setHandoffBusy(false)
    }
  }

  const dismissHandoffRecovery = (): void => {
    if (handoffBusy) return
    setPendingHandoffWorkId('')
    setHandoffRecovery(undefined)
  }

  const create = async (text: string, handoff: boolean): Promise<void> => {
    const title = text.trim()
    if (!title || busy || handoffBusy || pendingHandoffWorkId) return
    const normalizedTitle = compactGoalTitle(title)
    const signature = JSON.stringify({ title: normalizedTitle, goal: title, projectId })
    if (!createRequest.current || createRequest.current.signature !== signature) {
      createRequest.current = { signature, idempotencyKey: key() }
    }
    setBusy(true)
    setCreateError('')
    const requestIdentity = createRequest.current
    if (!requestIdentity) {
      setBusy(false)
      return
    }
    try {
      const result = await value(store.api.createWork({
        idempotencyKey: requestIdentity.idempotencyKey,
        title: normalizedTitle,
        goal: title,
        priority: 'normal',
        ...(projectId ? { origin: { kind: 'work-home', entry: 'home', sourceType: 'project', sourceId: projectId } } : {}),
      }))
      // Work 已经持久化。后续主控打开失败不能再重走创建阶段。
      createRequest.current = undefined
      setGoal('')
      await load()
      if (handoff) {
        await openMainControl(result.work.workId)
      } else {
        store.notify('工作任务已创建，尚未启动 Agent。')
        openWorkDetail(store, navigate, result.work.workId)
      }
    } catch (reason) {
      // 只有 createWork 本身失败才进入此分支；主控错误由 openMainControl 单独处理。
      setCreateError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  // 意图卡只给出可继续输入的起点：带上意图前缀与冒号，并把光标放到末尾。
  const chooseIntent = (title: string): void => {
    const draft = intentDraft(title)
    setGoal(draft)
    window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLTextAreaElement>('[data-home-goal]')
      if (!input) return
      input.focus()
      input.setSelectionRange(draft.length, draft.length)
    })
  }
  const openAllWorksAction = (): void => openAllWorks(store, navigate)
  const entryLocked = busy || handoffBusy || !!pendingHandoffWorkId
  const listPending = listLoading && works === undefined

  return <div className="twb-home">
    <section className="twb-card twb-home-start">
      <div className="twb-section-head">
        <div><h2>你现在想完成什么工作？<Hint text="项目是可选上下文。正式工作统一先创建 Work，再用同一个 Work ID 打开 SuperAgent 主控。" /></h2></div>
        <button onClick={() => { void load() }} disabled={entryLocked || listLoading} aria-busy={listLoading || undefined}><RefreshCw size={14} />{listLoading ? '正在刷新…' : '刷新'}</button>
      </div>
      <div className="twb-home-goal">
        <textarea rows={4} data-home-goal aria-label="工作目标" value={goal} disabled={entryLocked} onChange={event => setGoal(event.target.value)} placeholder="例如：分析登录接口偶发超时并提出修复方案" />
        <select aria-label="工作项目" value={projectId} disabled={entryLocked} onChange={event => onProjectChange(event.target.value)}>
          <option value="">不关联项目</option>
          {state.workspace?.projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}
        </select>
        <div className="twb-home-goal-actions"><button disabled={!goal.trim() || entryLocked} onClick={() => { void create(goal, false) }}><Plus size={14} />仅创建工作任务</button><button className="twb-primary" disabled={!goal.trim() || entryLocked} onClick={() => { void create(goal, true) }}><Bot size={14} />交给主控安排</button></div>
      </div>
      {createError && <div className="twb-alert" role="alert"><strong>工作创建失败</strong><span>{createError}</span></div>}
      {listError && <div className="twb-alert" role="status"><strong>工作列表刷新失败</strong><span>{listError}。已有列表快照会保留，可以重试刷新。</span></div>}
      {handoffRecovery && <div className="twb-alert" role="alert">
        <strong>{handoffRecovery.outcome === 'accepted'
          ? '规划请求已受理，主控页面未打开'
          : handoffRecovery.outcome === 'unknown'
            ? '规划请求结果待核对'
            : '工作已创建，规划未发送'}</strong>
        <span>{handoffRecovery.outcome === 'accepted'
          ? '工作已创建且主控已受理规划请求，仅主控页面未能自动打开。请查看已创建工作，无需重复发送。'
          : handoffRecovery.outcome === 'unknown'
            ? '工作已创建，但无法确认主控是否已收到规划请求。请先查看已创建工作核对状态，避免重复发送。'
            : '主控暂未受理规划请求，不会重复创建工作。可仅重试当前工作的规划交接，或先查看已创建工作。'}</span>
        <div className="twb-inline-actions">
          {handoffRecovery.outcome === 'not-sent' && <button type="button" disabled={handoffBusy} onClick={() => { void openMainControl(handoffRecovery.workId) }}>{handoffBusy ? '正在重试…' : '重试发送规划请求'}</button>}
          <button type="button" disabled={handoffBusy} onClick={() => openWorkDetail(store, navigate, handoffRecovery.workId)}>查看已创建工作</button>
          <button type="button" disabled={handoffBusy} onClick={dismissHandoffRecovery}>{handoffRecovery.outcome === 'accepted' ? '继续新建' : '暂不交接，继续新建'}</button>
        </div>
      </div>}
    </section>
    <section className="twb-home-intents">
      <div className="twb-section-head"><div><h2>快速发起<Hint text="意图卡只提供建议，最终计划由主控结合上下文决定。" /></h2></div></div>
      <div className="twb-home-intent-grid">{intents.map(item => { const Icon = item.icon; return <button key={item.id} className="twb-home-intent" disabled={entryLocked} onClick={() => chooseIntent(item.title)}><Icon size={18} /><strong>{item.title}</strong><span>{item.description}</span></button> })}</div>
    </section>
    {scenarioEntries}
    <details className="twb-card twb-home-secondary"><summary className="twb-home-history-summary">工作记录与进度</summary><div className="twb-home-secondary-body"><section className="twb-home-columns">
      <HomeList loading={listPending} title="等你处理的工作" empty="暂无需要处理的工作" works={works?.filter(work => work.status === 'waiting_human')} onOpenAll={openAllWorksAction} onOpenWork={workId => openWorkDetail(store, navigate, workId)} footer={<p className="twb-muted twb-home-list-note">问题、缺陷、方案、用例与任务单的待决事项在「待我决定」。<button className="twb-link" onClick={() => navigate('cockpit')}>去查看<ArrowRight size={13} /></button></p>} />
      <HomeList loading={listPending} title="阻塞" empty="暂无阻塞工作任务" works={blocked} onOpenAll={openAllWorksAction} onOpenWork={workId => openWorkDetail(store, navigate, workId)} />
      <HomeList loading={listPending} title="正在进行" empty="暂无进行中的工作任务" works={active} onOpenAll={openAllWorksAction} onOpenWork={workId => openWorkDetail(store, navigate, workId)} />
      {!!handedOff?.length && <HomeList loading={listPending} title="已交给主控" empty="暂无已交给主控的工作任务" works={handedOff} onOpenAll={openAllWorksAction} onOpenWork={workId => openWorkDetail(store, navigate, workId)} />}
    </section>
    <HomeList loading={listPending} title="最近成果" empty="暂无已完成工作任务" works={recent} onOpenAll={openAllWorksAction} onOpenWork={workId => openWorkDetail(store, navigate, workId)} /></div></details>
  </div>
}

function HomeList({ title, empty, works, loading = false, collapsed = false, onOpenAll, onOpenWork, footer }: { title: string; empty: string; works?: Work[]; loading?: boolean; collapsed?: boolean; onOpenAll: () => void; onOpenWork: (workId: string) => void; footer?: React.ReactNode }) {
  const viewAll = <button className="twb-link" onClick={onOpenAll}>查看全部<ArrowRight size={13} /></button>
  const body = <>
    {works === undefined ? <p className="twb-muted twb-home-list-empty" role="status">{loading ? '正在读取工作任务…' : '工作列表暂不可用'}</p>
      : works.length === 0 ? <p className="twb-muted twb-home-list-empty">{empty}</p>
        : <ul>{works.slice(0, 5).map(work => <li key={work.workId}><button className="twb-home-work" onClick={() => onOpenWork(work.workId)}><strong>{work.title}</strong><span>{stateText(work)} · {work.priority}</span></button></li>)}</ul>}
    {footer}
  </>
  return collapsed
    ? <details className="twb-card twb-home-list twb-home-history"><summary className="twb-home-history-summary">{title}</summary><div className="twb-section-head"><span className="twb-muted">最近五条记录</span>{viewAll}</div>{body}</details>
    : <section className="twb-card twb-home-list"><div className="twb-section-head"><h2>{title}</h2>{viewAll}</div>{body}</section>
}
