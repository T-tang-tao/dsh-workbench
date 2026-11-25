import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Boxes, RefreshCw } from 'lucide-react'
import type { AgentCenterTeam } from '../agentCenter.js'
import { Badge, Card, Empty, Hint, Loading, type ModuleProps } from '../ui.js'
import { extensionGroups, extensionRows, extensionStatusLabel, extensionStatusTone, type ExtensionKind } from './agentCenter/extensionsView.js'

type Loadable<T> =
  | { status: 'absent'; value?: T }
  | { status: 'loading'; value?: T }
  | { status: 'ready'; value: T }
  | { status: 'error'; value?: T; error: string }

const EXTENSIONS_HINT = '工作区只读目录：Skills、插件、工具来自 preset 包声明与本包 skills 目录；used-by 回到团队画布并选中该 Agent。未知显示「未上报」，不写成 0。'

export function Extensions({ store, navigate, services }: ModuleProps) {
  const service = services?.agentCenter
  const [state, setState] = useState<Loadable<AgentCenterTeam>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'' | ExtensionKind>('')

  const load = useCallback(() => {
    if (!service) { setState({ status: 'absent' }); return }
    setState(current => ({ status: 'loading', value: current.value }))
    void service.team()
      .then(value => setState({ status: 'ready', value }))
      .catch(error => setState(current => ({ status: 'error', value: current.value, error: error instanceof Error ? error.message : String(error) })))
  }, [service])
  useEffect(() => { load() }, [load])

  const agents = state.value?.agents ?? []
  const sets = state.value?.extensions ?? []
  const rows = useMemo(() => extensionRows(sets, agents), [sets, agents])
  const filtered = useMemo(() => rows.filter(row => {
    if (kind && row.kind !== kind) return false
    const text = query.trim().toLowerCase()
    return !text || [row.name, row.source, ...row.agents.map(agent => agent.name)].some(value => value.toLowerCase().includes(text))
  }), [rows, kind, query])
  const groups = extensionGroups(filtered)
  const counts = useMemo(() => ({
    skills: rows.filter(row => row.kind === 'skill').length,
    plugins: rows.filter(row => row.kind === 'plugin').length,
    tools: rows.filter(row => row.kind === 'tool').length,
  }), [rows])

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
      <p className="twb-muted">Skills · 插件 · 工具；Agent 不再是扩展条目，单个 Agent 的分配在团队画布右侧档案里。</p>
      <div className="twb-ext-summary" aria-label="扩展统计">
        <span><b>{counts.skills}</b>Skills</span>
        <span><b>{counts.plugins}</b>插件</span>
        <span><b>{counts.tools}</b>工具</span>
        <span><b>{sets.length}</b>已上报 Agent</span>
      </div>
      <div className="twb-asset-filters">
        <label className="twb-search"><span className="twb-sr-only">搜索扩展</span>
          <input aria-label="搜索扩展" value={query} placeholder="搜索名称、来源或被哪些 Agent 使用" onChange={event => setQuery(event.target.value)} />
        </label>
        <select aria-label="按扩展类型筛选" value={kind} onChange={event => setKind(event.target.value as '' | ExtensionKind)}>
          <option value="">全部类型</option><option value="skill">Skills</option><option value="plugin">插件</option><option value="tool">工具</option>
        </select>
        {(query || kind) && <button onClick={() => { setQuery(''); setKind('') }}>清空筛选</button>}
      </div>

      {state.status === 'error' && <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>扩展读取失败：{state.error}</span><button onClick={load}>重试</button></div>}
      {state.status === 'loading' && rows.length === 0 && <Loading label="正在读取扩展…" />}
      {state.status !== 'loading' && sets.length === 0 && <Empty title="扩展数据未上报"
        action={<button onClick={load}><RefreshCw size={14} />重新读取</button>}>
        <p>Host 未返回 Agent 扩展投影；本页不显示 0 或演示数据。</p>
      </Empty>}
      {sets.length > 0 && filtered.length === 0 && <Empty title="没有匹配的扩展" action={<button onClick={() => { setQuery(''); setKind('') }}>清空筛选</button>}><p>当前筛选条件下没有扩展；清空后查看全部。</p></Empty>}

      {groups.map(group => <section className="twb-ext-group" key={group.kind} aria-label={`${group.label}（${group.rows.length}）`}>
        <h3 className="twb-ext-group-head">{group.label}<span>{group.rows.length}</span></h3>
        <div className="twb-ext-list">
          <div className="twb-ext-columns" aria-hidden="true"><span>名称</span><span>状态</span><span>来源</span><span>被哪些 Agent 使用</span></div>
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
