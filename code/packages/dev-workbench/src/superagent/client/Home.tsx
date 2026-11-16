import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { SuperagentStore } from './store.ts'
import { preferredProject } from './store.ts'
import { enterProject, type SuperagentServices } from './session.ts'

/**
 * The sidebar entry opens the project conversation directly. The panel only renders
 * while the session is being created, or when no project can be opened.
 */
export function SuperagentHome({ store, services }: { store: SuperagentStore; services: SuperagentServices }) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const started = useRef(false)
  const [phase, setPhase] = useState<'entering' | 'ready' | 'failed'>('entering')
  const [error, setError] = useState<string>()

  useEffect(() => { void store.connect() }, [store])

  useEffect(() => {
    if (started.current || !snap.workspace) return
    const preferred = preferredProject(snap.workspace)
    const project = snap.workspace.projects.find(item => item.id === preferred) ?? snap.workspace.projects[0]
    if (!project) { setPhase('ready'); return }
    started.current = true
    void enterProject(store, services, project.id).catch(reason => {
      setPhase('failed')
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [snap.workspace, store, services])

  const enter = (projectId: string): void => {
    setPhase('entering')
    setError(undefined)
    started.current = true
    void enterProject(store, services, projectId).catch(reason => {
      setPhase('failed')
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }

  if (!snap.workspace) {
    return (
      <div className="sa-home">
        <div className="sa-home-card">
          <p className="sa-eyebrow">SuperAgent</p>
          <h1>正在连接工作台…</h1>
          <p className="sa-sub">{snap.loading ? '读取项目与主控会话。' : snap.error ?? '暂时无法读取工作台项目。'}</p>
        </div>
      </div>
    )
  }

  if (phase === 'entering') {
    return (
      <div className="sa-home">
        <div className="sa-home-card">
          <div className="sa-pulse" />
          <p className="sa-eyebrow">SuperAgent</p>
          <h1>正在进入任务工作台</h1>
          <p className="sa-sub">打开项目主控会话，右侧工作流会显示任务进行到哪一步、该干什么。</p>
        </div>
      </div>
    )
  }

  return (
    <div className="sa-home">
      <div className="sa-home-card">
        <p className="sa-eyebrow">SuperAgent</p>
        <h1>选择一个项目开始</h1>
        <p className="sa-sub">问题、记录、需求都交给主控 Agent；右侧工作流显示流程、当前步骤和下一步动作。</p>
        {error && <p className="sa-banner bad">{error}</p>}
        <div className="sa-home-projects">
          {snap.workspace.projects.map(project => (
            <button key={project.id} className="sa-project-card" onClick={() => enter(project.id)}>
              <strong>{project.name}</strong>
              <span>{project.projectRoot}</span>
            </button>
          ))}
        </div>
        {!snap.workspace.workbenchAvailable && (
          <p className="sa-banner">开发工作台当前不可用：可以进入主控会话，但无法读取项目资产或创建任务。</p>
        )}
      </div>
    </div>
  )
}
