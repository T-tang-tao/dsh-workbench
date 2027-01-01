import React, { useEffect, useState } from 'react'
import { ChevronRight, Plus, Clock3, CircleAlert } from 'lucide-react'
import type { WorkPage, CockpitProjectRow } from '../../shared/api.js'
import { workBelongsToProject } from '../../superagent/client/immersiveProjectScope.js'
import { workDisplayHeading } from '../workTitle.js'
import { value } from '../api.js'
import type { ModuleProps } from '../ui.js'
import { Artifacts } from './Artifacts.js'
import type { RunView } from '../../shared/api.js'
import { openWorkDetail } from './Home.js'
import type { AttentionTodo } from './collab.js'

type Props = Pick<ModuleProps,'store'|'state'|'navigate'> & {
  firstPage?:()=>Promise<WorkPage>
  project: CockpitProjectRow
  todos: AttentionTodo[]
  onTodo: (item: AttentionTodo) => void
  openGoal?: (projectId:string,workId:string)=>void
  releaseEnabled: boolean
  testing: boolean
  activity: React.ReactNode
}

export function ProjectHome({store,state,navigate,project,firstPage,todos,onTodo,openGoal,testing,releaseEnabled,activity}: Props) {
  useEffect(()=>{
    if(typeof store.api.projectGitStatus === 'function') void store.loadProjectGit()
    if(releaseEnabled && typeof store.api.releases === 'function') void store.loadReleases()
  },[project.id,store,releaseEnabled])
  const git=state.projectGit
  const branch=git?.code.isRepository ? git.code.branch : git?.root.branch
  const versions=releaseEnabled && state.releases?.projectId===project.id ? state.releases.releases.filter(item=>item.status==='active') : []
  const release=versions.length===1 ? versions[0] : undefined
  const [page,setPage] = useState<WorkPage>()
  const [error,setError] = useState(false)
  const [cursor,setCursor] = useState<string>()
  const [attempt,retry] = useState(0)
  const [loading,setLoading] = useState(true)
  useEffect(() => {
    let live = true
    setLoading(true)
    setError(false)
    if (!store.api.listWorkPage) {
      setError(true)
      setLoading(false)
      return
    }
    void (!cursor && firstPage ? firstPage() : value(store.api.listWorkPage({projectId:project.id,limit:100,cursor,includeArchived:false}))).then(next => {
      if (!live) return
      setPage(old => ({...next,items:[...new Map([...(cursor ? old?.items ?? [] : []),...next.items]
        .filter(w => workBelongsToProject(w,project.id)).map(w=>[w.workId,w])).values()]}))
    }).catch(()=>{if(live)setError(true)}).finally(()=>{if(live)setLoading(false)})
    return () => {live=false}
  },[store,project.id,cursor,attempt,firstPage])
  const [runs,setRuns]=useState<RunView[]>()
  const [historyError,setHistoryError]=useState(false)
  const [source,setSource]=useState<{id:string;scroll:number}>()
  useEffect(()=>{
    let live=true
    setRuns(undefined)
    setHistoryError(false)
    if(testing && store.api.historyPage) {
      void value(store.api.historyPage({projectId:project.id,offset:0,limit:5}))
        .then(result=>{if(live)setRuns(result.items.filter(row=>row.projectId===project.id))})
        .catch(()=>{if(live)setHistoryError(true)})
    }
    return ()=>{live=false}
  },[store,project.id,testing,attempt])
  const works=page?.items ?? []
  const summary=project.summary
  const open=(id:string)=>{
    if(store.getSnapshot().filters.projectId!==project.id) return
    if(openGoal) openGoal(project.id,id)
    else openWorkDetail(store,navigate,id)
  }
  const reports=works.flatMap(w=>w.artifacts.filter(a=>a.type==='test_report').map(a=>({w,a})))
  if(testing && source && state.artifact?.runId===source.id) return <section aria-label="测试交付物详情">
    <button autoFocus onClick={()=>{
      const id=source.id
      setSource(undefined)
      requestAnimationFrame(()=>{
        const button=Array.from(document.querySelectorAll<HTMLButtonElement>('.twb-v11-home [data-report]')).find(el=>el.dataset.report===id)
        button?.closest('main')?.scrollTo({top:source.scroll})
        button?.focus({preventScroll:true})
      })
    }}>← 返回项目总览</button>
    <Artifacts store={store} state={state} navigate={navigate}/>
  </section>
  return <section className="twb-v11-home"  aria-label="项目总览">
    <header><div><h1>{project.name}</h1>
        <div className="v11-project-meta">
          {release?.owner && <span>{release.owner}</span>}
          {branch && <span>分支 {branch}</span>}
          {versions.length>0 && <button className="twb-link" onClick={()=>navigate('releases')}>{release?.name || (versions.length+' 个进行中版本')} ›</button>}
          {release?.plannedAt && <span>计划发布 {release.plannedAt.slice(0,10)}</span>}
        </div>
      </div>
      <button onClick={()=>navigate('overview')}>项目资料</button>
      <button className="twb-primary" onClick={()=>navigate('home')}><Plus size={15}/>发起目标</button>
    </header>
    <div className="v11-columns"><div>
      <section><h2>业务目标 {page && !page.hasMore && <small>{works.length}</small>}</h2>
        {works.map(w=>{
          const plan=w.plans.find(p=>p.status==='active')
          const steps=plan?w.steps.filter(s=>s.planId===plan.planId):[]
          const done=steps.filter(s=>s.status==='succeeded' && s.acceptedRunId).length
          const failed=steps.filter(s=>s.status==='failed').length
          return <button className="v11-row" key={w.workId} onClick={()=>open(w.workId)}>
            <span><strong title={w.title}>{workDisplayHeading(w.title,w.goal || w.title).title}</strong><small>{w.workId.slice(0,8)}{w.owner && ' · '+w.owner} · {w.dueAt?'计划 '+w.dueAt.slice(0,10):'更新 '+w.updatedAt.slice(0,10)}</small></span>
            {!!steps.length && <span><progress max={steps.length} value={done}/> {done}/{steps.length} 已验收</span>}
            <span className={failed?'twb-tone-red':''}>{failed?failed+' 项失败':({draft:'草稿',ready:'就绪',waiting_human:'待决定',blocked:'阻塞',in_progress:'执行中',completed:'已完成',canceled:'已取消',failed:'失败'} as Record<string,string>)[w.status]||w.status}</span><ChevronRight size={15}/>
          </button>
        })}
        {!store.api.listWorkPage?<p>当前宿主不支持读取目标列表</p>:error?<button onClick={()=>retry(n=>n+1)}>读取失败，重试</button>:loading?<p role="status">读取目标…</p>:page?.hasMore?<button onClick={()=>setCursor(page.nextCursor)}>继续加载目标</button>:!works.length?<p>暂无目标，发起目标后可在这里查看进度。</p>:null}
      </section>
      <section><h2>待我决定 {todos.length>0 && <small>{todos.length}</small>}</h2>
        {todos.map(t=><button className="v11-row" key={t.source+t.id} onClick={()=>onTodo(t)}><CircleAlert size={16}/><span><strong>{t.title}</strong><small>{t.sourceLabel} · {t.atLabel}</small></span><ChevronRight size={15}/></button>)}
        {!todos.length && <p>{project.pending===0?'暂无项目资产待办':'待办汇总尚未就绪'}</p>}
      </section>
    </div><aside>
      <section><h2>Agent 动态</h2>{activity}</section>
      <section><h2>测试交付物</h2>
      {testing && runs?.map(run=><button className="v11-row" key={run.runId} data-report={run.runId} onClick={event=>{
        if(store.getSnapshot().filters.projectId!==project.id)return
        setSource({id:run.runId,scroll:event.currentTarget.closest('main')?.scrollTop??0})
        void store.openArtifact(run.runId)
      }}><span><strong>{run.env} · {run.suite}</strong><small>{run.runId}</small></span>
        {!run.archiveComplete?'归档不完整':run.effectivePass?'有效通过':'未有效通过'}<ChevronRight size={15}/></button>)}
      {historyError && <button onClick={()=>retry(n=>n+1)}>读取归档失败，重试</button>}
      {reports.map(({w,a})=><button className="v11-row" key={a.artifactId} onClick={()=>open(w.workId)}><span>{a.title}<small>{w.title} · v{a.latestVersion}</small></span><ChevronRight size={15}/></button>)}
      {!reports.length && !runs?.length && !historyError && <p>{error?'交付物读取失败':loading?'正在读取…':'已加载目标中暂无测试报告'}</p>}</section>
      <section><h2>测试与风险</h2>{summary?<><p>{summary.requirements ? '需求覆盖 '+summary.coveredRequirements+' / '+summary.requirements : '暂无需求覆盖数据'}</p><p>未关闭缺陷 {summary.openDefects}</p></>:!state.cockpit ? state.loading.includes('cockpit') ? <p>正在汇总项目数据…</p> : <button onClick={()=>void store.loadCockpit()}>汇总失败，重试</button> : <p>项目统计暂不可用</p>}
      {project.risks.map(r=><p key={r}><Clock3 size={13}/> {r}</p>)}</section>
    </aside></div>
  </section>
}
