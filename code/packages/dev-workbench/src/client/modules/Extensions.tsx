import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Boxes, RefreshCw } from 'lucide-react'
import type { AgentCenterTeam } from '../agentCenter.js'
import { Badge, Card, Empty, Hint, Loading, type ModuleProps } from '../ui.js'
import { extensionCatalogCounts, extensionGroups, extensionRows, extensionStatusLabel, extensionStatusTone, type ExtensionKind } from './agentCenter/extensionsView.js'

type Loadable<T> =
  | { status: 'absent'; value?: T }
  | { status: 'loading'; value?: T }
  | { status: 'ready'; value: T }
  | { status: 'error'; value?: T; error: string }

const EXTENSIONS_HINT = '工作区只读目录：来源是 preset 包声明或本包 Skills 目录，不代表已注册、已授权或实际调用。关联 Agent 来自计划配置；未知显示「未上报」。'

export function Extensions({ store, navigate, services }: ModuleProps) {
  const service = services?.agentCenter
  const [state, setState] = useState<Loadable<AgentCenterTeam>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [source, setSource] = useState('')
  const [readAt, setReadAt] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'' | ExtensionKind>('')

  const load = useCallback(() => {
    if (!service) { setState({ status: 'absent' }); return }
    setState(current => ({ status: 'loading', value: current.value }))
    void service.team()
      .then(value => { setReadAt(new Date().toLocaleTimeString()); setState({ status: 'ready', value }) })
      .catch(error => setState(current => ({ status: 'error', value: current.value, error: error instanceof Error ? error.message : String(error) })))
  }, [service])
  useEffect(() => { load() }, [load])

  const agents = state.value?.agents ?? []
  const sets = state.value?.extensions ?? []
  const rows = useMemo(() => extensionRows(sets, agents), [sets, agents])
  const filtered = useMemo(() => rows.filter(row => {
    if (source && source !== row.source) return false
    if (kind && row.kind !== kind) return false
    const text = query.trim().toLowerCase()
    return !text || [row.name, row.source, ...row.agents.map(agent => agent.name)].some(value => value.toLowerCase().includes(text))
  }), [rows, kind, query, source])
  const groups = extensionGroups(filtered)
  const counts = useMemo(() => extensionCatalogCounts(sets, rows), [sets, rows])

  const openAgent = (agentId: string): void => {
    store.openTeamAgent(agentId)
    navigate('policy')
  }

  if (!service) {
    return <div className="twb-module"><section className="twb-card" aria-label="扩展">
      <div className="twb-section-head"><div><h2><Boxes size={18} />扩展<Hint text={EXTENSIONS_HINT} /></h2></div></div>
      <div className="twb-alert" role="status"><AlertTriangle size={15} /><span>SuperAgent 服务未加载，扩展目录暂时不可用；工作与项目空间不受影响。</span></div>
    </section></div>
  }

  return <div className="twb-module twb-extension-page">
    <Card title={<><Boxes size={18} />扩展</>} hint={EXTENSIONS_HINT}
      actions={<button aria-label="重新读取扩展" disabled={state.status === 'loading'} onClick={load}>
        <RefreshCw size={14} className={state.status === 'loading' ? 'twb-spin' : undefined} />刷新
      </button>}>
      <p className="twb-muted">已知声明与目录条目；关联 Agent 不代表实际使用。注册：未上报 · 项目授权：未上报 · 实际调用：查看执行记录。</p>
      <div className="twb-ext-summary" aria-label="扩展统计">
        <span><b>{counts.skills ?? '未上报'}</b>Skills（已知）</span>
        <span><b>{counts.plugins ?? '未上报'}</b>插件（已知）</span>
        <span><b>{counts.tools ?? '未上报'}</b>工具（已知）</span>
        <span><b>{counts.agents ?? '未上报'}</b>目录已知 Agent</span>
      </div>
      <div className="twb-asset-filters">
        <label className="twb-search"><span className="twb-sr-only">搜索扩展</span>
          <input aria-label="搜索扩展" value={query} placeholder="搜索名称、来源或关联 Agent" onChange={event => setQuery(event.target.value)} />
        </label>
        <select aria-label="按扩展类型筛选" value={kind} onChange={event => setKind(event.target.value as '' | ExtensionKind)}>
          <option value="">全部类型</option><option value="skill">Skills</option><option value="plugin">插件</option><option value="tool">工具</option>
        </select>
        <select aria-label="按扩展来源筛选" value={source} onChange={event => setSource(event.target.value)}>
          <option value="">全部来源</option>
          {Array.from(new Set(rows.map(row => row.source))).sort().map(item => <option value={item} key={item}>{item}</option>)}
        </select>
        {readAt && <small>最近读取 {readAt}</small>}
        {(query || kind || source) && <button onClick={() => { setQuery(''); setKind(''); setSource('') }}>清空筛选</button>}
      </div>

      {state.status !== 'ready' && state.value && <p className="twb-muted">当前显示旧快照，等待重新读取。</p>}
      {state.status === 'error' && <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>扩展读取失败：{state.error}</span><button onClick={load}>重试</button></div>}
      {state.status === 'loading' && rows.length === 0 && <Loading label="正在读取扩展…" />}
      {state.status !== 'loading' && counts.agents === null && <Empty title="扩展数据未上报"
        action={<button onClick={load}><RefreshCw size={14} />重新读取</button>}>
        <p>Host 未返回 Agent 扩展投影；本页不显示 0 或演示数据。</p>
      </Empty>}
      {counts.agents !== null && filtered.length === 0 && <Empty title="没有匹配的扩展" action={<button onClick={() => { setQuery(''); setKind(''); setSource('') }}>清空筛选</button>}><p>当前筛选条件下没有扩展；清空后查看全部。</p></Empty>}

      {groups.map(group => <section className="twb-ext-group" key={group.kind} aria-label={`${group.label}（${group.rows.length}）`}>
        <h3 className="twb-ext-group-head">{group.label}<span>{group.rows.length}</span></h3>
        <div className="twb-ext-list">
          <div className="twb-ext-columns" aria-hidden="true"><span>名称</span><span>运行时可用性</span><span>声明/目录来源</span><span>计划关联 Agent</span></div>
          {group.rows.map(row => <div className="twb-ext-row" key={row.key}>
            <span className="twb-ext-name">{row.name}</span>
            <Badge tone={extensionStatusTone(row.status)}>{extensionStatusLabel(row.status)}</Badge>
            <span className="twb-ext-source">{row.source}</span>
            <span className="twb-ext-usedby">{row.agents.map(agent => <button key={agent.agentId} type="button" onClick={() => openAgent(agent.agentId)}>{agent.name}</button>)}</span>
          </div>)}
        </div>
      </section>)}
    </Card>
  </div>
}
