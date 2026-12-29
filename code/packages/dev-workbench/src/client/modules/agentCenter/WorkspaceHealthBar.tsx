import React from 'react'
import { time } from '../../../superagent/client/labels.js'
import type { WorkspaceHealthView } from './agentCenterView.js'

/**
 * 工作区运行摘要条。
 *
 * 口径只取 `WorkspaceHealthView`：`runningSlots/maxSlots` 是 Host 全局 Worker 槽位，
 * 由 mergeWorkspaceHealth 取一次最大值，绝不按项目累加；失败项目单列，不写成 0。
 * 数据陈旧、部分项目失败、各项目上报的 Worker 不一致都在这里说明，不让卡片各自解释。
 */
export function WorkspaceHealthBar({ health }: { health: WorkspaceHealthView }): React.ReactElement {
  const workerReported = health.maxSlots > 0 || health.runningSlots > 0
  const occupied = health.occupiedSlots
  const waitingRecovery = occupied === undefined ? 0 : Math.max(0, occupied - health.runningSlots)
  const items: { label: string; value: string; note: string }[] = [
    { label: '项目', value: String(health.projects), note: health.failedProjects > 0 ? `${health.failedProjects} 个暂不可用` : '可访问项目' },
    { label: '需求', value: String(health.tickets), note: '已读取项目的合计' },
    { label: occupied === undefined ? '运行中' : '槽位占用', value: workerReported ? `${occupied ?? health.runningSlots} / ${health.maxSlots}` : `${health.runningSlots}`, note: occupied === undefined ? (workerReported ? '全局 Worker 槽位' : '上限未上报') : `实际运行 ${health.runningSlots} · 非运行占用 ${waitingRecovery}` },
    { label: '排队', value: String(health.queue), note: '等待 Worker 槽位' },
    { label: '待人工', value: String(health.pendingHuman), note: '待验收 / 阻塞 / 暂停' },
    { label: '待审批', value: String(health.pendingApprovals), note: '审批请求待处理' },
    { label: '异常', value: String(health.failed), note: health.effectsFailed > 0 ? `另有 ${health.effectsFailed} 条投递失败` : '失败需求' },
  ]
  return <section className="twb-ac-health" aria-label="工作区运行状态">
    <div className="twb-ac-health-metrics">
      {items.map(item => <div className="twb-ac-health-item" key={item.label}>
        <span>{item.label}</span>
        <strong>{item.value}</strong>
        <small>{item.note}</small>
      </div>)}
    </div>
    <div className="twb-ac-health-notes">
      <span>Worker 数是 Host 上报的全局值，不按项目累加。</span>
      {health.updatedAt && <span>数据更新 {time(health.updatedAt)}</span>}
      {health.failedProjects > 0 && <span className="twb-ac-warn-text">{health.failedProjects} 个项目暂不可用，未计入合计。</span>}
      {health.stale && <span className="twb-ac-warn-text">最近一次刷新失败，显示的是上次成功读取的快照。</span>}
      {waitingRecovery > 0 && <span className="twb-ac-warn-text">{waitingRecovery} 个槽位非运行占用，等待停止确认或恢复。</span>}
      {health.workerMismatch && <span className="twb-ac-warn-text">各项目上报的 Worker 数不一致，按 Host 上报值展示，状态可能未同步。</span>}
      {!workerReported && <span className="twb-ac-warn-text">Host 未上报 Worker 槽位，上限未知；「运行中 0」不代表没有任务。</span>}
    </div>
  </section>
}
