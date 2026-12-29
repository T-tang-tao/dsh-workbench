import React from 'react'
import type { ProjectGitTopologyView } from '../../shared/api.js'
import { GitBranch } from 'lucide-react'

export function ProjectGitSummary({data, loading, error, onRefresh}: {
  data?: ProjectGitTopologyView
  loading: boolean
  error?: string
  onRefresh: () => void
}) {
  const rows = data ? [
    {label:'项目根目录', state:data.root},
    {label:'代码目录', state:data.code},
    {label:'文档工作区', state:data.workspace},
  ] : []
  return <section className="twb-release-git-summary" aria-label="项目仓库状态">
    <div className="twb-section-head"><h3><GitBranch size={16} />项目仓库状态</h3></div>
    {loading ? <p role="status" className="twb-muted">正在读取仓库状态…</p>
      : error ? <div role="alert" className="twb-release-inline-empty"><span>{error}</span><button onClick={onRefresh}>重试</button></div>
      : !data ? <div className="twb-release-inline-empty"><span className="twb-muted">仓库状态尚未读取</span><button onClick={onRefresh}>读取状态</button></div>
      : <div className="twb-table-scroll twb-release-table" role="region" aria-label="项目仓库列表" tabIndex={0}>
        <table><thead><tr><th>目录</th><th>当前分支</th><th>本地状态</th><th>远端 origin</th></tr></thead>
          <tbody>{rows.map(({label,state}) => <tr key={label}><td>{label}{state.path && <div className="twb-muted" title={state.path}>{state.path}</div>}</td>
            <td>{state.isRepository ? state.branch || '待确认' : '—'}</td><td>{!state.isRepository ? '未检测到独立仓库' : state.dirty === null ? '状态待确认' : state.dirty ? '有未提交改动' : '工作区干净'}</td>
            <td>{state.isRepository ? state.remote || '未读取到 origin' : '—'}</td></tr>)}</tbody></table>
      </div>}
  </section>
}
