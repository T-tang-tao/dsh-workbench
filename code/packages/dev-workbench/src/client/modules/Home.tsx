import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Bot, Bug, CheckCircle2, FlaskConical, GitBranch, Lightbulb, Plus, RefreshCw } from 'lucide-react'
import { errorText, value } from '../api.js'
import { Hint, type ModuleProps } from '../ui.js'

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

/** 意图卡把标题变成可继续编辑的目标前缀；单独导出便于测试。 */
export function intentDraft(title: string): string { return `${title}：` }

export function Home({ store, state, navigate, services }: ModuleProps) {
  const [goal, setGoal] = useState('')
  const [projectId, setProjectId] = useState(state.filters.projectId || '')
  const [works, setWorks] = useState<Work[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = async (): Promise<void> => {
    try { setError(''); setWorks(await value(store.api.listWorks({ limit: 100 }))) } catch (reason) { setError(errorText(reason)); setWorks(undefined) }
  }
  useEffect(() => { void load() }, [])
  const active = useMemo(() => works?.filter(work => work.status === 'in_progress'), [works])
  const blocked = useMemo(() => works?.filter(work => work.status === 'blocked'), [works])
  const recent = useMemo(() => works?.filter(work => work.status === 'completed').slice(0, 5), [works])
  const handedOff = useMemo(() => works?.filter(work => work.mainControl && ['draft', 'ready', 'failed'].includes(work.status)), [works])
  const create = async (text: string, handoff: boolean): Promise<void> => {
    const title = text.trim(); if (!title || busy) return
    setBusy(true); setError('')
    try {
      const result = await value(store.api.createWork({ idempotencyKey: key(), title: title.slice(0, 200), goal: title, priority: 'normal', ...(projectId ? { origin: { kind: 'work-home', entry: 'home', sourceType: 'project', sourceId: projectId } } : {}) }))
      if (handoff) {
        if (services?.superagentWorkControl) {
          await services.superagentWorkControl.open(result.work.workId)
        } else if (services?.superagentHandoff) {
          if (!projectId) throw new Error('请先选择项目，再交给主控安排。')
          await services.superagentHandoff.openTask({ projectId, title, body: `已创建工作任务 ${result.work.workId}。请围绕该目标分析上下文并制定计划与步骤。` })
        } else {
          throw new Error('智能任务模块未加载，暂时无法交给主控安排。')
        }
      }
      setGoal(''); await load(); store.notify(handoff ? '工作任务已创建，已交给 SuperAgent 主控安排。' : '工作任务已创建，尚未启动 Agent。')
      // 仅创建 Work 后直接打开它：首页面板只收进行中/待决定，草稿 Work 不给入口会让人以为没建成。
      if (!handoff) { store.setViewFilter('work-center', { query: result.work.workId }); navigate('work-center') }
    } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  // 意图卡只给出可继续输入的起点：带上意图前缀与冒号，并把光标放到末尾；直接填标题会变成不可用的目标。
  const chooseIntent = (title: string): void => {
    const draft = intentDraft(title)
    setGoal(draft)
    window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>('[data-home-goal]')
      if (!input) return
      input.focus()
      input.setSelectionRange(draft.length, draft.length)
    })
  }
  return <div className="twb-home">
    <section className="twb-card twb-home-start"><div className="twb-section-head"><div><h2>你现在想完成什么工作？<Hint text="项目是可选上下文；创建工作任务和交给主控安排是两个不同动作。" /></h2></div><button onClick={() => { void load() }} disabled={busy}><RefreshCw size={14} />刷新</button></div>
      <div className="twb-home-goal"><input data-home-goal value={goal} onChange={event => setGoal(event.target.value)} placeholder="例如：分析登录接口偶发超时并提出修复方案" /><select aria-label="工作项目" value={projectId} onChange={event => setProjectId(event.target.value)}><option value="">不关联项目</option>{state.workspace?.projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}</select><button className="twb-primary" disabled={!goal.trim() || busy} onClick={() => { void create(goal, true) }}><Bot size={14} />交给主控安排</button><button disabled={!goal.trim() || busy} onClick={() => { void create(goal, false) }}><Plus size={14} />仅创建工作任务</button></div>
      {error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{error}</span></div>}
    </section>
    <section className="twb-home-intents"><div className="twb-section-head"><div><h2>快速发起<Hint text="意图卡只提供建议，最终计划由主控结合上下文决定。" /></h2></div></div><div className="twb-home-intent-grid">{intents.map(item => { const Icon = item.icon; return <button key={item.id} className="twb-home-intent" onClick={() => chooseIntent(item.title)}><Icon size={18} /><strong>{item.title}</strong><span>{item.description}</span></button> })}</div></section>
    <section className="twb-home-columns">
      <HomeList title="等你处理的工作" empty="暂无需要处理的工作" works={works?.filter(work => work.status === 'waiting_human')} onOpen={() => navigate('work-center')} footer={<p className="twb-muted twb-home-list-note">问题、缺陷、方案、用例与任务单的待决事项在「待我决定」。<button className="twb-link" onClick={() => navigate('cockpit')}>去查看<ArrowRight size={13} /></button></p>} />
      <HomeList title="正在进行" empty="暂无进行中的工作任务" works={active} onOpen={() => navigate('work-center')} />
      {!!handedOff?.length && <HomeList title="已交给主控" empty="暂无已交给主控的工作任务" works={handedOff} onOpen={() => navigate('work-center')} />}
      <HomeList title="阻塞" empty="暂无阻塞工作任务" works={blocked} onOpen={() => navigate('work-center')} />
      <HomeList title="最近成果" empty="暂无已完成工作任务" works={recent} onOpen={() => navigate('work-center')} />
    </section>
  </div>
}

function HomeList({ title, empty, works, onOpen, footer }: { title: string; empty: string; works?: Work[]; onOpen: () => void; footer?: React.ReactNode }) {
  return <section className="twb-card twb-home-list"><div className="twb-section-head"><h2>{title}</h2><button className="twb-link" onClick={onOpen}>查看全部<ArrowRight size={13} /></button></div>{works === undefined ? <p className="twb-muted twb-home-list-empty">暂不可用</p> : works.length === 0 ? <p className="twb-muted twb-home-list-empty">{empty}</p> : <ul>{works.slice(0, 5).map(work => <li key={work.workId}><button className="twb-home-work" onClick={onOpen}><strong>{work.title}</strong><span>{stateText(work)} · {work.priority}</span></button></li>)}</ul>}{footer}</section>
}
