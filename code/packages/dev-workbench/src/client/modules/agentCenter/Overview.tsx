import React, { useMemo } from 'react'
import { ArrowRight, FolderKanban, RefreshCw, Search, Settings2, TriangleAlert } from 'lucide-react'
import { overviewSort, type OverviewSort, type ProjectSummaryView, type WorkspaceHealthView } from './agentCenterView.js'
import { WorkspaceHealthBar } from './WorkspaceHealthBar.js'
import { ProjectSummaryCard } from './ProjectSummaryCard.js'
import { Banner, EmptyBlock, LoadingBlock } from './AgentCenterCommon.js'

/** 健康过滤与「只看需我处理」；保持为纯本地视图条件，不进 Host 查询。 */
export type OverviewHealthFilter = 'all' | 'attention' | 'bad' | 'ok'
export interface OverviewFilter { health: OverviewHealthFilter; onlyMine: boolean }
export const EMPTY_OVERVIEW_FILTER: OverviewFilter = { health: 'all', onlyMine: false }

const HEALTH_FILTER_LABEL: Record<OverviewHealthFilter, string> = { all: '全部', attention: '需关注', bad: '异常', ok: '正常' }
const SORT_LABEL: Record<OverviewSort, string> = { risk: '风险优先', recent: '最近活动', name: '名称', favorite: '常用优先' }

function needsMe(view: ProjectSummaryView): boolean {
  if (view.error || view.level === 'bad' || view.level === 'attention') return true
  return Boolean(view.counts && (view.counts.attention > 0 || view.counts.pendingApprovals > 0))
}

function matchesQuery(view: ProjectSummaryView, keyword: string): boolean {
  if (!keyword) return true
  const current = view.current
  return [view.name, view.projectId, view.root, current?.title, current?.ticketId, view.searchText]
    .some(value => value?.toLowerCase().includes(keyword))
}

/**
 * Agent Center 总览：工作区健康摘要 + 项目卡网格。
 * 默认不自动进入任何项目；打开画布由用户点卡片触发。
 */
export function Overview({ views, health, loading, error, query, onQuery, filter, onFilter, sort, onSort, favorites = [], onToggleFavorite, onOpenProject, onOpenOrchestrator, onRefresh, onOpenProjects, onOpenConfig }: {
  views: ProjectSummaryView[]
  health: WorkspaceHealthView
  loading: boolean
  error?: string
  query: string
  onQuery: (value: string) => void
  filter: OverviewFilter
  onFilter: (patch: Partial<OverviewFilter>) => void
  sort: OverviewSort
  onSort: (value: OverviewSort) => void
  favorites?: readonly string[]
  onToggleFavorite?: (projectId: string) => void
  onOpenProject: (projectId: string) => void
  onOpenOrchestrator: (projectId: string) => void
  onRefresh: () => void
  onOpenProjects?: () => void
  onOpenConfig?: () => void
}): React.ReactElement {
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return overviewSort(views, sort, favorites).filter(view => {
      if (!matchesQuery(view, keyword)) return false
      if (filter.onlyMine && !needsMe(view)) return false
      if (filter.health === 'all') return true
      return view.level === filter.health
    })
  }, [views, sort, query, filter, favorites])

  if (!views.length) {
    if (loading) {
      return <section className="twb-ac-overview" aria-busy="true">
        <LoadingBlock text="正在读取各项目的运行状态…" />
        <div className="twb-ac-grid twb-ac-skeleton-grid" aria-hidden="true">
          <div className="twb-ac-skeleton" /><div className="twb-ac-skeleton" /><div className="twb-ac-skeleton" />
        </div>
      </section>
    }
    return <section className="twb-ac-overview">
      {error
        ? <>
          <Banner tone="error" title="工作区运行状态读取失败" detail={error} retry="重新读取" onRetry={onRefresh} busy={loading} />
          <EmptyBlock title="还没有可展示的项目" detail="读取失败时不显示 0；重试后仍为空，说明工作区尚未登记项目。" />
        </>
        : <EmptyBlock
          title="工作区还没有项目"
          detail="新建或接入项目后，这里会汇总每个项目的运行状态、当前工作项与待处理异常。"
          action={<>
            {onOpenProjects && <button type="button" className="twb-primary" onClick={onOpenProjects}><FolderKanban size={14} />去项目空间</button>}
            {onOpenConfig && <button type="button" onClick={onOpenConfig}><Settings2 size={14} />项目配置</button>}
          </>}
        />}
    </section>
  }

  return <section className="twb-ac-overview" aria-label="运行总览">
    <WorkspaceHealthBar health={health} />
    {error && <Banner tone="error" title="最近一次总览刷新失败" detail={error} retry="重试" onRetry={onRefresh} busy={loading} />}
    {(() => {
      const attention = views.filter(view => view.error || view.level === 'attention' || view.level === 'bad').slice(0, 4)
      if (attention.length === 0) return null
      return <section className="twb-ac-attention-strip" aria-label="最近需要关注">
        <strong>最近需要关注</strong>
        <div>
          {attention.map(view => <button type="button" key={view.projectId} onClick={() => onOpenProject(view.projectId)}>
            <span>{view.name || view.projectId}</span>
            <small>{view.error ?? view.reasons[0] ?? '需要关注'}</small>
          </button>)}
        </div>
      </section>
    })()}

    <div className="twb-ac-toolbar" aria-label="总览筛选">
      <label className="twb-ac-search">
        <Search size={15} aria-hidden="true" />
        <input aria-label="搜索项目或需求" data-ac-search placeholder="搜索项目名称、编号、路径或任一需求标题" value={query} onChange={event => onQuery(event.target.value)} />
      </label>
      <select aria-label="按健康度筛选项目" value={filter.health} onChange={event => onFilter({ health: event.target.value as OverviewHealthFilter })}>
        {(Object.keys(HEALTH_FILTER_LABEL) as OverviewHealthFilter[]).map(value => <option key={value} value={value}>{HEALTH_FILTER_LABEL[value]}</option>)}
      </select>
      <label className="twb-ac-check">
        <input type="checkbox" checked={filter.onlyMine} onChange={event => onFilter({ onlyMine: event.target.checked })} />
        <span>只看需我处理</span>
      </label>
      <select aria-label="项目排序" value={sort} onChange={event => onSort(event.target.value as OverviewSort)}>
        {(['risk', 'recent', 'name', 'favorite'] as OverviewSort[]).map(value => <option key={value} value={value}>{SORT_LABEL[value]}</option>)}
      </select>
      <button type="button" disabled={loading} aria-busy={loading || undefined} onClick={onRefresh}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />{loading ? '正在刷新…' : '刷新'}</button>
    </div>

    {filtered.length
      ? <div className="twb-ac-grid">
        {filtered.map(view => <ProjectSummaryCard
          key={view.projectId}
          view={view}
          busy={loading}
          favorite={favorites.includes(view.projectId)}
          onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(view.projectId) : undefined}
          onOpen={() => onOpenProject(view.projectId)}
          onOpenOrchestrator={() => onOpenOrchestrator(view.projectId)}
          onRetry={onRefresh}
        />)}
      </div>
      : <EmptyBlock
        title="没有匹配的项目"
        detail="当前搜索或健康度筛选把所有项目都排除了；清空条件可查看全部项目。"
        action={<button type="button" onClick={() => { onQuery(''); onFilter(EMPTY_OVERVIEW_FILTER) }}><TriangleAlert size={14} />清空筛选</button>}
      />}
    {filtered.length > 0 && <p className="twb-ac-overview-foot">
      <span>共 {views.length} 个项目{filtered.length !== views.length ? `，当前显示 ${filtered.length} 个` : ''}。</span>
      <span>点项目卡进入项目画布；主控会话只打开该项目真实的 orchestrator 会话。<ArrowRight size={13} aria-hidden="true" /></span>
    </p>}
  </section>
}
