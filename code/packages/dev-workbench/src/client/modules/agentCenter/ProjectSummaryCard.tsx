import React from 'react'
import { Bot, FolderKanban, RefreshCw, Star, TriangleAlert } from 'lucide-react'
import { relativeTime } from '../../../superagent/client/labels.js'
import type { ProjectSummaryView } from './agentCenterView.js'
import { HealthTag, shortRoot } from './AgentCenterCommon.js'

/**
 * 总览项目卡：只渲染 ProjectSummaryView 里的真实字段。
 *
 * 数据必须能区分四种情况：读取失败（无 counts）、未知（无健康信息）、真实的 0、以及正常数据；
 * 失败项目只影响这一张卡，并提供重试，不把错误写成 0。
 */
export function ProjectSummaryCard({ view, onOpen, onOpenOrchestrator, onRetry, busy = false, favorite = false, onToggleFavorite }: {
  view: ProjectSummaryView
  onOpen: () => void
  onOpenOrchestrator: () => void
  onRetry?: () => void
  busy?: boolean
  favorite?: boolean
  onToggleFavorite?: () => void
}): React.ReactElement {
  const name = view.name || view.projectId || '未命名项目'
  const counts = view.counts
  const unknown = !counts
  const failed = Boolean(view.error) && !counts
  return <article className={`twb-ac-project${failed ? ' twb-ac-project-failed' : ''}`} aria-label={`项目 ${name} 的运行摘要`}>
    <header className="twb-ac-project-head">
      <h2 className="twb-ac-project-title">{name}</h2>
      {onToggleFavorite && <button
        type="button"
        className={`twb-ac-star${favorite ? ' is-favorite' : ''}`}
        aria-pressed={favorite}
        aria-label={`${favorite ? '取消收藏' : '收藏'}项目：${name}`}
        title={favorite ? '取消收藏' : '收藏项目（仅本机视图偏好）'}
        onClick={onToggleFavorite}
      ><Star size={14} aria-hidden="true" /></button>}
      <HealthTag level={view.level} />
    </header>
    <p className="twb-ac-project-root" title={view.root || undefined}>{shortRoot(view.root)}</p>

    {unknown
      ? <div className={failed ? 'twb-ac-project-error' : 'twb-ac-project-unknown'} role={failed ? 'alert' : 'status'}>
        <TriangleAlert size={14} aria-hidden="true" />
        <span>{failed ? (view.error || '项目看板读取失败') : '看板未返回内容，状态未知；这不代表 0 个需求。'}</span>
        {onRetry && <button type="button" disabled={busy} onClick={onRetry}><RefreshCw size={13} className={busy ? 'twb-spin' : ''} />重试</button>}
      </div>
      : <>
        {view.error && <p className="twb-ac-project-stale" role="status">最近刷新失败：{view.error}；下面是上次成功读取的快照。</p>}
        <div className="twb-ac-project-reasons">
          {view.reasons.length > 0
            ? view.reasons.slice(0, 3).map((reason, index) => <span key={`${reason}:${index}`}>{reason}</span>)
            : <span className="twb-ac-muted">{view.level === 'ok' ? '没有需要关注的原因' : '没有可展示的原因，状态未知'}</span>}
        </div>
        {counts && <dl className="twb-ac-project-counts" aria-label="需求计数">
          <div><dt>活动</dt><dd>{counts.active}</dd></div>
          <div><dt>执行中</dt><dd>{counts.running}</dd></div>
          <div><dt>排队</dt><dd>{counts.queued}</dd></div>
          <div><dt>待人工</dt><dd>{counts.attention}</dd></div>
          <div><dt>待审批</dt><dd>{counts.pendingApprovals}</dd></div>
          <div><dt>已完成</dt><dd>{counts.completed}</dd></div>
          <div><dt>失败</dt><dd>{counts.failed}</dd></div>
        </dl>}
        <div className="twb-ac-project-current">
          <h3>当前工作项</h3>
          {view.current
            ? <div className="twb-ac-project-current-body">
              <strong>{view.current.title}</strong>
              <p>
                <span>{view.current.statusLabel}</span>
                <span>阶段 {view.current.stageLabel}</span>
                {view.current.agentName && <span>执行 Agent {view.current.agentName}</span>}
              </p>
              {(view.current.nextAction || view.current.waitingLabel) && <p className="twb-ac-muted">
                {view.current.nextAction ? `下一步：${view.current.nextAction}` : ''}
                {view.current.nextAction && view.current.waitingLabel ? ' · ' : ''}
                {view.current.waitingLabel ? `等待：${view.current.waitingLabel}` : ''}
              </p>}
            </div>
            : <p className="twb-ac-muted">当前没有进行中的需求（完成与取消不计入）。</p>}
        </div>
      </>}

    <footer className="twb-ac-project-foot">
      <span className="twb-ac-muted">{counts && view.updatedAt ? `更新于 ${relativeTime(view.updatedAt)}` : '更新时间未知'}</span>
      <div className="twb-ac-inline">
        <button type="button" className="twb-primary" disabled={busy} onClick={onOpen} aria-label={`打开项目画布：${name}`}><FolderKanban size={14} aria-hidden="true" />打开项目画布</button>
        <button type="button" disabled={busy} onClick={onOpenOrchestrator} aria-label={`打开主控会话：${name}`}><Bot size={14} aria-hidden="true" />主控会话</button>
      </div>
    </footer>
  </article>
}
