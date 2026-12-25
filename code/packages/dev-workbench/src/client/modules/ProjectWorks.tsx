import React, { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import type { Work } from '../../shared/api.js'
import { errorText, value, type WorkbenchRemote } from '../api.js'
import { Status, Empty, Hint, Loading, formatTime, WORK_PRIORITY_LABELS } from '../ui.js'

export function ProjectWorks({ api, projectId }: { api: WorkbenchRemote; projectId: string }) {
  const [works, setWorks] = useState<Work[]>([])
  const [selected, setSelected] = useState<Work | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async (silent = false) => {
    if (!projectId) { setWorks([]); setLoading(false); return }
    if (silent) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const result = await value(api.listProjectWorks({ projectId, limit: 100 }))
      setWorks(result)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [api, projectId])

  useEffect(() => { void load(); }, [load])

  const open = async (workId: string) => {
    try {
      const result = await value(api.getWork(workId))
      setSelected(result)
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  if (!projectId) return <section className="twb-card"><Empty title="尚未选择项目"><p>选择项目后即可查看它关联的工作任务。</p></Empty></section>

  return <div className="twb-project-works">
    <div className="twb-section-head">
      <div><h2>项目关联工作<Hint text="关联视图，不创建或复制工作。" /></h2></div>
      <button disabled={loading || refreshing} onClick={() => void load(true)}><RefreshCw size={14} className={refreshing ? 'twb-spin' : undefined} />刷新</button>
    </div>
    {error && <div className="twb-alert" role="alert"><strong>关联工作读取失败</strong><span>{error}</span><button onClick={() => void load(true)}>重试</button></div>}
    {selected ? <section className="twb-card">
      <div className="twb-work-detail-toolbar"><button onClick={() => setSelected(null)}><ArrowLeft size={14} />返回关联工作</button></div>
      <h3>{selected.title}</h3>
      <p>{selected.goal}</p>
      <dl className="twb-work-detail-meta">
        <div><dt>状态</dt><dd><Status value={selected.status} namespace="work" /></dd></div>
        <div><dt>优先级</dt><dd>{WORK_PRIORITY_LABELS[selected.priority]}</dd></div>
        <div><dt>任务编号</dt><dd><code>{selected.workId}</code></dd></div>
        <div><dt>关联项目</dt><dd>{selected.projectLinks.map(link => link.projectId).join('、') || '未关联'}</dd></div>
        <div><dt>最近更新</dt><dd>{formatTime(selected.updatedAt)}</dd></div>
      </dl>
      <p className="twb-muted">到「工作任务」编辑或执行。</p>
    </section> : <section className="twb-card">
      <div className="twb-section-head"><h3>关联 Work（{works.length}）</h3></div>
      {loading && !works.length ? <Loading label="正在读取项目关联工作…" /> :
        !works.length ? <Empty title="当前项目还没有关联工作"><p>在「工作任务」创建后关联本项目。</p></Empty> :
        <div className="twb-table-scroll"><table><thead><tr><th>工作目标</th><th>状态</th><th>优先级</th><th>关联关系</th><th>最近更新</th><th>操作</th></tr></thead><tbody>
          {works.map(work => {
            const link = work.projectLinks.find(item => item.projectId === projectId)
            return <tr key={work.workId}>
              <td><strong>{work.title}</strong><small className="twb-muted"><code>{work.workId}</code></small></td>
              <td><Status value={work.status} namespace="work" /></td>
              <td>{WORK_PRIORITY_LABELS[work.priority]}</td>
              <td>{link?.isPrimary ? '主项目' : link?.relationType || '关联项目'}</td>
              <td>{formatTime(work.updatedAt)}</td>
              <td><button className="twb-link" onClick={() => void open(work.workId)}>查看<ArrowRight size={13} /></button></td>
            </tr>
          })}
        </tbody></table></div>}
    </section>}
  </div>
}
