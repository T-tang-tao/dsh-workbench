/** §6 摘要条：回答「阶段推进到哪 / 几个参与 Agent / 几个在跑 / 几个工作项 / 几条消息」。 */
import React, { useMemo } from 'react'
import type { FleetForest, FleetProps } from './fleetForest.ts'
import { buildFleetWorkItems, fleetDetail } from './fleetForest.ts'
import { buildFleetFocus, focusSummary } from './focus.ts'

export function PulseHeader({ task, store, selectedNodeId, focus: focusProp, onFocus }: FleetProps & { forest: FleetForest }) {
  const detail = fleetDetail(store)
  const workItems = buildFleetWorkItems(task, detail).length
  const messages = detail?.messages.length ?? 0
  // 统计全部取自 host 的 stats 口径：阶段按 Ticket 阶段、参与 Agent 与运行 Worker 按 Assignment，
  // 不再用图形节点数冒充成员数（重试克隆节点、未开始阶段都不会虚增）。
  const stats = task.stats
  const focus = useMemo(
    () => focusProp ?? buildFleetFocus(task, detail, selectedNodeId),
    [focusProp, task, detail, selectedNodeId],
  )
  const focusLabel = focus ? focusSummary(focus) : ''

  return (
    <section className="fleet-pulse-header" aria-label="编队摘要">
      <dl className="fleet-pulse-stats">
        <div className="fleet-pulse-stat">
          <dt>阶段</dt>
          <dd>{stats.stagesPassed}/{stats.stagesTotal}</dd>
        </div>
        <div className="fleet-pulse-stat"><dt>参与 Agent</dt><dd>{stats.participantAgents}</dd></div>
        <div className="fleet-pulse-stat"><dt>运行 Worker</dt><dd className="fleet-pulse-running">{stats.runningWorkers}</dd></div>
        <div className="fleet-pulse-stat"><dt>工作项</dt><dd>{workItems}</dd></div>
        <div className="fleet-pulse-stat"><dt>消息</dt><dd>{messages}</dd></div>
      </dl>
      {focus && (
        <button
          type="button"
          className="fleet-focus-pill"
          onClick={() => onFocus(null)}
          aria-label={`取消聚焦 ${focusLabel}`}
        >
          已聚焦：{focusLabel} <span aria-hidden="true">✕</span>
        </button>
      )}
    </section>
  )
}
