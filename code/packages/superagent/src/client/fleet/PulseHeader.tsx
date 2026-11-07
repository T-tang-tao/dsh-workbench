/** §6 摘要条：一处回答「几个 Agent / 几个在跑 / 几个工作项 / 几条消息」。 */
import React from 'react'
import type { FleetForest, FleetProps } from './fleetForest.ts'
import { buildFleetWorkItems, fleetDetail, nodeHasRecord } from './fleetForest.ts'
import { STAGE_LABEL, statusClass } from '../labels.ts'

export function PulseHeader({ task, store, selectedNodeId, onFocus, forest }: FleetProps & { forest: FleetForest }) {
  const detail = fleetDetail(store)
  const recorded = task.nodes.filter(nodeHasRecord).length
  const running = task.nodes.filter(node => statusClass(node.status) === 'active').length
  const workItems = buildFleetWorkItems(task, detail).length
  const messages = detail?.messages.length ?? 0
  const focus = selectedNodeId ? forest.byId.get(selectedNodeId) : undefined
  const focusLabel = focus
    ? `${focus.node.roleLabel}${focus.node.stage ? ` · ${STAGE_LABEL[focus.node.stage]}` : ''}`
    : ''

  return (
    <section className="fleet-pulse-header" aria-label="编队摘要">
      <dl className="fleet-pulse-stats">
        <div className="fleet-pulse-stat"><dt>Agent 数</dt><dd>{recorded}</dd></div>
        <div className="fleet-pulse-stat"><dt>运行中</dt><dd className="fleet-pulse-running">{running}</dd></div>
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
