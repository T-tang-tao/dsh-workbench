import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bot, RefreshCw } from 'lucide-react'
import type { CapabilityView } from '../../shared/api.js'
import {
  AVAILABILITY_LABEL, EMPTY_CAPABILITY_FILTER, HEALTH_LABEL, assignableOf, capabilityOwners, capabilityTypes,
  filterCapabilities, groupCapabilities, ownerLabel, summarizeCapabilities, typeLabel, typeLabel as capabilityTypeLabel,
  type CapabilityFilter,
} from '../agentCenter.js'
import { Badge, Card, Empty, Hint, Loading, type ModuleProps } from '../ui.js'

/**
 * 能力目录（Agent 中心 · 工作区级页面，只读）。
 *
 * 展示 Host 上报的统一能力目录：Agent、工作台工具与 Python 测试引擎。可用性只代表 Host 上报，
 * 不代表验收通过；项目如何收窄由项目策略与执行期权限决定，本页不做任何写操作。
 */

type CatalogState =
  | { status: 'loading'; capabilities: CapabilityView[] }
  | { status: 'ready'; capabilities: CapabilityView[] }
  | { status: 'error'; capabilities: CapabilityView[]; error: string }
  | { status: 'absent'; capabilities: CapabilityView[] }

const HINT = '只读汇总 Host 上报的能力目录（Agent + 工作台工具 + Python 测试引擎）。可用性不代表验收通过；项目如何收窄由「团队与规则」里的项目策略与执行期权限决定。'

function availabilityTone(value: CapabilityView['availability']): 'green' | 'red' | 'amber' | 'gray' {
  return value === 'available' ? 'green' : value === 'unavailable' ? 'red' : value === 'unknown' ? 'amber' : 'gray'
}

function healthTone(value: CapabilityView['health']): 'green' | 'red' | 'amber' | 'gray' {
  if (value === 'healthy') return 'green'
  if (value === 'unhealthy') return 'red'
  return value === 'unknown' ? 'gray' : 'amber'
}

/** 纯展示：五态（加载 / 就绪 / 空 / 失败 / 服务缺失）由 props 驱动，便于 SSR 单测。 */
export function CapabilityCatalogView({ state, filter, onFilter, onReload, onOpenBoard }: {
  state: CatalogState
  filter: CapabilityFilter
  onFilter: (patch: Partial<CapabilityFilter>) => void
  onReload: () => void
  onOpenBoard: () => void
}) {
  const filtered = useMemo(() => filterCapabilities(state.capabilities, filter), [state.capabilities, filter])
  const groups = useMemo(() => groupCapabilities(filtered), [filtered])
  const buckets = useMemo(() => summarizeCapabilities(state.capabilities), [state.capabilities])
  const types = useMemo(() => capabilityTypes(state.capabilities), [state.capabilities])
  const owners = useMemo(() => capabilityOwners(state.capabilities), [state.capabilities])
  const busy = state.status === 'loading'
  const filtering = Boolean(filter.query.trim() || filter.type || filter.availability || filter.health || filter.owner)

  if (state.status === 'absent') {
    return <section className="twb-card" aria-label="能力目录">
      <div className="twb-section-head"><div><h2><Bot size={18} />能力目录<Hint text={HINT} /></h2></div></div>
      <div className="twb-alert" role="status">
        <AlertTriangle size={15} />
        <span>SuperAgent 服务未加载，能力目录暂时不可用；工作首页、工作任务与项目空间不受影响。</span>
        <button onClick={onOpenBoard}><Bot size={14} />打开 SuperAgent 看板</button>
      </div>
    </section>
  }

  return <Card
    title={<><Bot size={18} />能力目录</>}
    hint={HINT}
    actions={<button aria-busy={busy || undefined} disabled={busy} onClick={onReload} aria-label="重新读取能力目录">
      <RefreshCw size={14} className={busy ? 'twb-spin' : ''} />{busy ? '正在读取…' : '重新读取'}
    </button>}
  >
    <p className="twb-muted">工作区级 · 所有项目共用；项目如何收窄由策略与执行期权限决定。</p>
    {state.status === 'error' && <div className="twb-alert" role="alert">
      <AlertTriangle size={15} />
      <span>能力目录读取失败：{state.error}</span>
      <button onClick={onReload}><RefreshCw size={14} />重试</button>
    </div>}
    {buckets.total > 0 && <div className="twb-metrics twb-agent-metrics" aria-label="能力概览">
      <div className="twb-metric twb-metric-gray"><span>能力总数</span><strong>{buckets.total}</strong><p>来自 Host 能力目录</p></div>
      <div className="twb-metric twb-metric-green"><span>可用</span><strong>{buckets.available}</strong><p>可用且健康</p></div>
      <div className="twb-metric twb-metric-red"><span>需要关注</span><strong>{buckets.attention}</strong><p>不可用 / 降级 / 不健康</p></div>
      <div className="twb-metric twb-metric-amber"><span>状态未知</span><strong>{buckets.unknown}</strong><p>Host 未上报可判断字段</p></div>
    </div>}
    <div className="twb-asset-filters">
      <label className="twb-search"><span className="twb-sr-only">搜索能力</span>
        <input aria-label="搜索能力名称、编号或描述" value={filter.query} placeholder="搜索名称、编号或描述" onChange={event => onFilter({ query: event.target.value })} />
      </label>
      <select aria-label="按类型筛选" value={filter.type} onChange={event => onFilter({ type: event.target.value })}>
        <option value="">全部类型</option>{types.map(type => <option key={type} value={type}>{capabilityTypeLabel(type)}</option>)}
      </select>
      <select aria-label="按可用性筛选" value={filter.availability} onChange={event => onFilter({ availability: event.target.value })}>
        <option value="">全部可用性</option>{(Object.keys(AVAILABILITY_LABEL) as CapabilityView['availability'][]).map(value => <option key={value} value={value}>{AVAILABILITY_LABEL[value]}</option>)}
      </select>
      <select aria-label="按健康度筛选" value={filter.health} onChange={event => onFilter({ health: event.target.value })}>
        <option value="">全部健康度</option>{(Object.keys(HEALTH_LABEL) as CapabilityView['health'][]).map(value => <option key={value} value={value}>{HEALTH_LABEL[value]}</option>)}
      </select>
      <select aria-label="按来源筛选" value={filter.owner} onChange={event => onFilter({ owner: event.target.value })}>
        <option value="">全部来源</option>{owners.map(owner => <option key={owner} value={owner}>{ownerLabel(owner)}</option>)}
      </select>
      {filtering && <button onClick={() => onFilter({ ...EMPTY_CAPABILITY_FILTER })}>清空筛选</button>}
    </div>
    {state.status === 'loading' && state.capabilities.length === 0 && <Loading label="正在读取能力目录…" />}
    {state.status !== 'loading' && state.capabilities.length === 0 && <Empty title="Host 尚未上报任何能力"
      action={<button onClick={onReload}><RefreshCw size={14} />重新读取</button>}>
      <p>确认 SuperAgent 服务与 Python Runtime 已加载后重试；本页不显示 0 以外的占位数字。</p>
    </Empty>}
    {filtered.length === 0 && state.capabilities.length > 0 && <Empty title="没有匹配的能力"
      action={<button onClick={() => onFilter({ ...EMPTY_CAPABILITY_FILTER })}>清空筛选</button>}>
      <p>当前筛选条件下没有能力；清空后查看全部。</p>
    </Empty>}
    {groups.map(group => <section className="twb-agent-group" key={group.key} aria-label={`${group.label}（${group.items.length}）`}>
      <h3 className="twb-agent-group-title">{group.label} <span className="twb-muted">({group.items.length})</span></h3>
      <div className="twb-object-list">{group.items.map(item => <CapabilityRow key={item.capabilityId} item={item} />)}</div>
    </section>)}
    <p className="twb-muted">数据来自 SuperAgent Host 能力目录（Agent + 工作台工具 + Python 引擎）；可用性只代表 Host 上报，不代表已通过验收。</p>
  </Card>
}

function CapabilityRow({ item }: { item: CapabilityView }) {
  const assignable = assignableOf(item)
  const unique = (values: string[]): string => values.filter(Boolean).join(' · ') || '未声明'
  return <details className="twb-object" data-anchor-id={item.capabilityId}>
    <summary>
      <div className="twb-object-heading">
        <strong>{item.name || item.capabilityId}</strong>
        <code>{item.capabilityId}</code>
        <Badge tone={availabilityTone(item.availability)}>{AVAILABILITY_LABEL[item.availability] || item.availability}</Badge>
        <Badge tone={healthTone(item.health)}>{HEALTH_LABEL[item.health] || item.health}</Badge>
        {assignable !== undefined && <Badge tone={assignable ? 'blue' : 'gray'}>{assignable ? '可派发' : '不可派发'}</Badge>}
        <small>{typeLabel(item.type)} · {ownerLabel(item.owner)}</small>
      </div>
    </summary>
    <div className="twb-object-body">
      <p>{item.description || 'Host 未提供描述。'}</p>
      <dl className="twb-agent-facts">
        <div><dt>支持任务</dt><dd>{unique(item.supportedTasks)}</dd></div>
        <div><dt>作用域</dt><dd>{unique(item.supportedScopes)}</dd></div>
        <div><dt>所需权限</dt><dd>{unique(item.requiredPermissions)}</dd></div>
        <div><dt>并发类别</dt><dd>{item.concurrencyClass || '未声明'}</dd></div>
        <div><dt>版本</dt><dd>{item.version || '未声明'}</dd></div>
      </dl>
      <details className="twb-agent-schema">
        <summary>输入 / 输出 Schema</summary>
        <pre className="twb-preserve">{JSON.stringify({ input: item.inputSchema, output: item.outputSchema }, null, 2)}</pre>
      </details>
    </div>
  </details>
}

export function CapabilityCenter({ services }: ModuleProps) {
  const service = services?.agentCenter
  const [state, setState] = useState<CatalogState>(() => ({
    status: service ? 'loading' : 'absent',
    capabilities: [],
  }))
  const [filter, setFilter] = useState<CapabilityFilter>({ ...EMPTY_CAPABILITY_FILTER })
  const generation = useRef(0)

  const load = useCallback(() => {
    if (!service) { setState({ status: 'absent', capabilities: [] }); return }
    const token = ++generation.current
    setState(current => ({ status: 'loading', capabilities: current.capabilities }))
    void service.catalog()
      .then(capabilities => {
        if (token === generation.current) setState({ status: 'ready', capabilities })
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return
        // 失败保留上一次成功数据，只在顶部提示原因；绝不把未知写成 0。
        setState(current => ({ status: 'error', capabilities: current.capabilities, error: error instanceof Error ? error.message : String(error) }))
      })
  }, [service])

  useEffect(() => { load() }, [load])
  useEffect(() => () => { generation.current++ }, [])

  return <div className="twb-module">
    <CapabilityCatalogView
      state={state}
      filter={filter}
      onFilter={patch => setFilter(current => ({ ...current, ...patch }))}
      onReload={load}
      onOpenBoard={() => { void services?.openSuperagent?.() }}
    />
  </div>
}
