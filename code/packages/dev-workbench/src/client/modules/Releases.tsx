import React, { useEffect, useState } from 'react'
import { GitBranch, RefreshCw } from 'lucide-react'
import type { ReleaseBlocker, ReleasePlanView, ReleaseRequirementView } from '../../shared/api.js'
import { baselineLabel, branchSourceLabel, mergeStatusLabel, mergeStatusTone, releaseProgress, releaseStatusLabel, releaseStatusTone } from '../release-model.js'
import { Badge, Card, Empty, Loading, formatTime, type ModuleProps } from '../ui.js'

function BlockerList({ blockers }: { blockers: readonly ReleaseBlocker[] }) {
  if (!blockers.length) return <span className="twb-muted">无</span>
  return <ul className="twb-release-blockers">{blockers.map((item, index) => <li key={`${item.code}-${index}`}>
    <Badge tone={item.level === 'error' ? 'red' : item.level === 'warning' ? 'amber' : 'gray'}>{item.code}</Badge>
    <span>{item.message}</span>
  </li>)}</ul>
}

function RequirementRow({ row }: { row: ReleaseRequirementView }) {
  return <tr>
    <td>
      <strong>{row.requirementId}</strong>
      <div className="twb-muted">{row.title || '需求台账中未找到'}</div>
    </td>
    <td>{row.module || '—'}</td>
    <td>{row.requirementStatus || '待确认'}</td>
    <td>{row.featureBranch || <span className="twb-muted">未声明特性分支</span>}<div className="twb-muted">{branchSourceLabel(row.localRef, row.remoteRef)}</div></td>
    <td>{row.targetBranch || '—'}</td>
    <td>{row.testAssetBranch || '—'}</td>
    <td><Badge tone={mergeStatusTone(row.mergeStatus)}>{mergeStatusLabel(row.mergeStatus)}</Badge>{row.mergeCommit ? <div className="twb-muted">{row.mergeCommit.slice(0, 12)}</div> : null}</td>
    <td>{row.inBaseline === null ? <span className="twb-muted">待确认</span> : row.inBaseline ? '已进基线' : '未进基线'}</td>
    <td><BlockerList blockers={row.blockers} /></td>
  </tr>
}

function ReleaseDetail({ release }: { release: ReleasePlanView }) {
  const progress = releaseProgress(release)
  return <Card title={`${release.name} · ${release.releaseId}`} icon={<GitBranch size={16} />} description={`目标分支 ${release.targetBranch} · 基线 ${release.baselineBranch}${release.owner ? ` · 负责人 ${release.owner}` : ''}`}>
    <div className="twb-inline-actions">
      <Badge tone={releaseStatusTone(release.status)}>{releaseStatusLabel(release.status)}</Badge>
      <Badge tone="blue">需求 {progress.merged}/{progress.total} 已合并</Badge>
      <Badge tone={release.unknownCount ? 'gray' : 'green'}>待确认 {progress.unknown}</Badge>
      <Badge tone="green">已进基线 {release.inBaselineCount}</Badge>
      {release.plannedAt ? <span className="twb-muted">计划于 {release.plannedAt}</span> : null}
    </div>
    {release.notes ? <p className="twb-muted">{release.notes}</p> : null}
    {release.requirements.length
      ? <div className="twb-table-scroll"><table>
        <thead><tr><th>需求</th><th>模块</th><th>需求状态</th><th>特性分支</th><th>目标分支</th><th>测试资产分支</th><th>合并状态</th><th>基线</th><th>卡点</th></tr></thead>
        <tbody>{release.requirements.map(row => <RequirementRow key={row.requirementId} row={row} />)}</tbody>
      </table></div>
      : <p className="twb-muted">这个版本还没有需求集合。</p>}
    {release.blockers.length ? <div className="twb-release-release-blockers"><strong>版本卡点</strong><BlockerList blockers={release.blockers} /></div> : null}
  </Card>
}

export function Releases(props: ModuleProps) {
  const { store, state } = props
  const projectId = state.filters.projectId
  const [selected, setSelected] = useState('')
  useEffect(() => { void store.loadReleases() }, [store, projectId])

  const data = state.releases
  if (!projectId) return <Empty title="先选择项目">版本计划读取当前项目的 releases.yaml 与本机 Git 引用。</Empty>
  if (!data) return state.loading.includes('releases') ? <Loading label="正在读取版本计划…" /> : <Empty title="版本计划尚未读取">可点击刷新重新读取；页面只读，不修改台账与 Git。</Empty>

  const current = data.releases.find(release => release.releaseId === selected)

  return <>
    <Card
      title="版本计划"
      icon={<GitBranch size={16} />}
      description="按版本查看需求集合、分支归属与合并进度；页面只读本机资产与 Git 引用。"
      actions={<button className="twb-primary" disabled={state.loading.includes('releases')} onClick={() => { void store.loadReleases(true) }}><RefreshCw size={14} />刷新只读状态</button>}
    >
      <div className="twb-inline-actions">
        {data.git.available
          ? <Badge tone={data.git.refsFetched ? 'blue' : 'amber'}>{data.git.refsFetched ? `本机引用 · 上次获取 ${formatTime(data.git.lastFetchedAt) || data.git.lastFetchedAt}` : '本机引用 · 未获取远端'}</Badge>
          : <Badge tone="gray">Git 待确认 · {data.git.reason || '不可用'}</Badge>}
        <span className="twb-muted">台账 {data.ledgerPath}</span>
      </div>
      {!data.git.refsFetched && data.git.available ? <p className="twb-muted">本机尚未获取远端引用：远端分支与合并状态可能落后，页面不会把未知写成 0 或「远端不存在」。</p> : null}
      {data.errors.length ? <div className="twb-asset-warnings" role="alert"><strong>台账错误</strong><ul>{data.errors.map((message, index) => <li key={index}>{message}</li>)}</ul></div> : null}
      {data.warnings.length ? <div className="twb-asset-warnings"><strong>提示</strong><ul>{data.warnings.map((message, index) => <li key={index}>{message}</li>)}</ul></div> : null}
    </Card>

    {!data.ledgerFound || !data.releases.length
      ? <Empty title="还没有版本计划">
        在 {data.ledgerPath} 登记版本与需求集合后，这里会显示需求合并进度与分支归属；建立台账可交给 Agent 起草，由人确认。
      </Empty>
      : <Card title={`共 ${data.summary.releases} 个版本 · ${data.summary.requirements} 条需求`} description={`已合并 ${data.summary.merged} · 已进基线 ${data.summary.inBaseline} · 待确认 ${data.summary.unknown} · 卡点 ${data.summary.blockers}`}>
        <div className="twb-table-scroll"><table>
          <thead><tr><th>版本</th><th>状态</th><th>目标分支</th><th>需求</th><th>待确认</th><th>已进基线</th><th>卡点</th><th>最近检查</th><th /></tr></thead>
          <tbody>{data.releases.map(release => {
            const progress = releaseProgress(release)
            return <tr key={release.releaseId}>
              <td><strong>{release.name}</strong><div className="twb-muted">{release.releaseId}</div></td>
              <td><Badge tone={releaseStatusTone(release.status)}>{releaseStatusLabel(release.status)}</Badge></td>
              <td>{release.targetBranch}<div className="twb-muted">{baselineLabel(release)}</div></td>
              <td>{progress.merged}/{progress.total}</td>
              <td>{progress.unknown}</td>
              <td>{release.inBaselineCount}</td>
              <td>{release.blockers.length}</td>
              <td>{formatTime(release.checkedAt) || release.checkedAt}</td>
              <td><button type="button" className="twb-link" onClick={() => setSelected(release.releaseId === selected ? '' : release.releaseId)}>{release.releaseId === selected ? '收起' : '详情'}</button></td>
            </tr>
          })}</tbody>
        </table></div>
      </Card>}

    {current ? <ReleaseDetail release={current} /> : null}

    <p className="twb-muted">Git 读取为只读；push、PR、merge、建分支请在会话中交给 Agent，并由人确认。页面不提供这些写动作。</p>
  </>
}
