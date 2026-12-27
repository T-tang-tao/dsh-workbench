import React, { useEffect, useId, useRef, useState } from 'react'
import { Search, X, RefreshCw } from 'lucide-react'
import type { Work, WorkPage } from '../shared/api.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { WorkStatusBadge } from './WorkCenter.js'

export function validateProjectSearchResults(page: WorkPage, projectId: string): Work[] {
  const seen = new Set<string>()
  if (!projectId) throw new Error('请选择当前项目')
  for (const item of page.items) {
    if (!item.workId || seen.has(item.workId) || !item.projectLinks.some(link => link.projectId === projectId)) throw new Error('搜索响应与当前项目或任务身份不一致')
    seen.add(item.workId)
  }
  return page.items
}
export function nextSearchIndex(current: number, key: 'ArrowUp'|'ArrowDown', length: number): number {
  return length > 0 ? (current + (key === 'ArrowDown' ? 1 : -1) + length) % length : 0
}
interface SearchState { key: string; rows: Work[]; total: number; next?: string; loading: boolean; error?: string }
const empty = (key: string, loading = false): SearchState => ({ key,rows:[],total:0,loading })

/** Uses the authoritative Work page query, not a separate client index. */
export function TopWorkSearch({ api, projectId: currentId, projectName: currentName, projects, onOpenWork }: { projects?: readonly { id: string; name: string }[]; api: WorkbenchRemote; projectId: string; projectName: string; onOpenWork: (workId: string) => void }) {
  const panelId = useId(); const listId = panelId + '-results'
  const root = useRef<HTMLDivElement>(null); const trigger = useRef<HTMLButtonElement>(null); const input = useRef<HTMLInputElement>(null)
  const epoch = useRef(0)
  const activeRef = useRef(0)
  const [open,setOpen] = useState(false); const [query,setQuery] = useState(''); const [retry,setRetry] = useState(0); const [active,setActive] = useState(0)
  const [alternate, setAlternate] = useState<{ from: string; id: string }>()
  const target = currentId && alternate?.from === currentId ? projects?.find(item => item.id === alternate.id) : undefined
  const projectId = target?.id || currentId
  const projectName = target?.name || currentName
  useEffect(() => { setAlternate(undefined) }, [currentId, open])
  const scope = JSON.stringify([currentId,projectId,query.trim()])
  const [state,setState] = useState<SearchState>(()=>empty(''))
  const current = state.key === scope ? state : empty(scope,Boolean(query.trim()&&projectId))
  useEffect(()=>{
    const row=document.getElementById(listId+'-'+active)
    const list=document.getElementById(listId)
    if(!row||!list)return
    const rowBox=row.getBoundingClientRect(),listBox=list.getBoundingClientRect()
    if(rowBox.bottom>listBox.bottom)list.scrollTop+=rowBox.bottom-listBox.bottom
    if(rowBox.top<listBox.top)list.scrollTop-=listBox.top-rowBox.top
  },[active,listId,current.rows.length])
  const close = (restore = true) => { epoch.current += 1; setOpen(false); setQuery(''); if(restore) trigger.current?.focus({preventScroll:true}) }
  useEffect(()=>{
    if(!open)return
    input.current?.focus()
    const outside=(event:PointerEvent)=>{ if(root.current&&!root.current.contains(event.target as Node)) {epoch.current+=1;setOpen(false);setQuery('')} }
    document.addEventListener('pointerdown',outside)
    return()=>document.removeEventListener('pointerdown',outside)
  },[open])
  useEffect(()=>{
    const token=++epoch.current
    const term=query.trim()
    activeRef.current=0;setActive(0)
    if(!open || !projectId || !term){setState(empty(scope));return}
    setState(empty(scope,true))
    const timer=setTimeout(()=>{
      void value(api.listWorkPage({projectId,query:term,queryMode:'title-id',limit:20})).then(page=>{
        if(token!==epoch.current)return
        setState({key:scope,rows:validateProjectSearchResults(page,projectId),total:page.total,next:page.nextCursor,loading:false})
      }).catch(error=>{if(token===epoch.current)setState({...empty(scope),error:errorText(error)})})
    },200)
    return()=>{clearTimeout(timer);epoch.current+=1}
  },[api,open,projectId,scope,query,retry])
  const more=async()=>{
    if(!current.next||current.loading||!open||!projectId)return
    const token=++epoch.current
    const cursor=current.next
    setState({...current,loading:true,error:undefined})
    try{
      const page=await value(api.listWorkPage({projectId,query:query.trim(),queryMode:'title-id',limit:20,cursor}))
      if(token!==epoch.current)return
      const rows=validateProjectSearchResults(page,projectId)
      setState({key:scope,rows:[...current.rows,...rows.filter(item=>!current.rows.some(old=>old.workId===item.workId))],total:page.total,next:page.nextCursor,loading:false})
    }catch(error){if(token===epoch.current)setState({...current,loading:false,error:errorText(error)})}
  }
  const select=(item:Work|undefined)=>{
    if(!item||state.key!==scope||!item.projectLinks.some(link=>link.projectId===projectId))return
    close(false);onOpenWork(item.workId)
  }
  return <div className="twb-top-work-search" ref={root}>
    <button ref={trigger} type="button" aria-label="搜索当前项目工作任务" title={projectId ? `搜索 ${projectName || projectId} 的工作任务` : '先选择项目'} disabled={!projectId} aria-expanded={open} aria-controls={open?panelId:undefined} onClick={()=>open?close():setOpen(true)}><Search size={15}/><span>搜索任务</span></button>
    {open&&<section id={panelId} className="twb-top-work-popover" role="dialog" aria-label="当前项目工作任务搜索" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close()}}}>
      <div className="twb-top-work-heading"><strong>搜索工作任务</strong><span title={projectName||projectId}>{projectName||projectId||'未选择项目'}</span><button type="button" aria-label="关闭任务搜索" onClick={()=>close()}><X size={14}/></button></div>
      {projects && projects.length > 1 && <label className="twb-search-project">搜索范围
        <select aria-label="选择搜索项目" value={projectId} onChange={event => {
          epoch.current++
          setAlternate({ from: currentId, id: event.target.value })
          input.current?.focus()
        }}>
          {projects.map(item => <option key={item.id} value={item.id}>{item.name || item.id}{item.id === currentId ? '（当前项目）' : ''}</option>)}
        </select>
      </label>}
      <div className="twb-work-search"><Search size={15} aria-hidden/><input ref={input} role="combobox" aria-autocomplete="list" aria-label="按工作名称或编号搜索" aria-expanded="true" aria-controls={listId} aria-activedescendant={current.rows[active]?listId+'-'+active:undefined} placeholder="输入名称或编号" value={query} maxLength={200} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();activeRef.current=nextSearchIndex(activeRef.current,event.key as 'ArrowUp'|'ArrowDown',current.rows.length);setActive(activeRef.current)}
        else if(event.key==='Enter'&&current.rows[activeRef.current]){event.preventDefault();select(current.rows[activeRef.current])}
      }}/>{query&&<button type="button" aria-label="清空任务搜索" onClick={()=>{setQuery('');input.current?.focus()}}><X size={14}/></button>}</div>
      <div role="status" className="twb-muted twb-top-work-state">{!projectId?'当前项目不可用':current.loading&&!current.rows.length?'正在搜索…':!query.trim()?'输入工作名称或编号，在所选项目中查找':!current.error?current.total?`找到 ${current.total} 项工作`:'没有匹配的工作':null}</div>
      {current.error&&<div className="twb-alert" role="alert"><strong>任务搜索失败</strong><span>{current.error}</span><button type="button" onClick={()=>setRetry(v=>v+1)}><RefreshCw size={13}/>重试</button></div>}
      <div id={listId} className="twb-top-work-results" role="listbox" aria-label="工作任务搜索结果">{current.rows.map((item,index)=><button key={item.workId} id={listId+'-'+index} role="option" aria-selected={index===active} type="button" tabIndex={-1} onMouseEnter={()=>{activeRef.current=index;setActive(index)}} onClick={()=>select(item)}><strong>{item.title}</strong><span><WorkStatusBadge status={item.status}/><small>{projectName||projectId}</small><code title={item.workId}>{item.workId}</code></span></button>)}</div>
      {current.next&&<button type="button" disabled={current.loading} onClick={()=>void more()}>{current.loading?'正在加载…':'加载更多结果'}</button>}
    </section>}
  </div>
}
