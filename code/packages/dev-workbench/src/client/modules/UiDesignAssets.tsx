import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { UiDesignAssetSummary } from '../../shared/api.js'
import { errorText, value } from '../api.js'
import { Badge, Empty, Loading, formatTime, type ModuleProps, type Tone } from '../ui.js'

const qaTones: Record<string, Tone> = { pass: 'green', fail: 'red', blocked: 'amber', unverified: 'gray' }
const qaLabels: Record<string, string> = { pass: '通过', fail: '不通过', blocked: 'blocked', unverified: '未验证' }

/** 项目级设计资产：只读投影已接受的 Work 设计基线，不复制设计正文。 */
export function UiDesignAssets({ store, state, navigate }: ModuleProps) {
  const projectId = state.filters.projectId
  const [assets, setAssets] = useState<UiDesignAssetSummary[]>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const load = useCallback(async (): Promise<void> => {
    const token = ++request.current
    if (!projectId) { setAssets([]); setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      const result = await value(store.api.listProjectUiDesignAssets(projectId))
      if (token === request.current && store.getSnapshot().filters.projectId === projectId) setAssets(result)
    } catch (cause) {
      if (token !== request.current || store.getSnapshot().filters.projectId !== projectId) return
      setError(errorText(cause))
      setAssets(undefined)
    } finally {
      if (token === request.current) setLoading(false)
    }
  }, [store, projectId])
  useEffect(() => { setAssets(undefined); void load(); return () => { request.current += 1 } }, [load])

  return <section className="twb-card">
    <div className="twb-section-head">
      <div>
        <h2>设计资产</h2>
        <p className="twb-muted">当前项目已批准的工作任务设计基线。项目索引状态来自 `ui_baseline` Promotion，验收状态来自 `qa_report`；这里只读投影，不复制设计正文。</p>
      </div>
      <button disabled={loading || !projectId} onClick={() => { void load() }}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />刷新</button>
    </div>
    {!projectId
      ? <Empty title="先选择项目"><p>设计资产按项目范围展示；在顶部选择项目后再查看。</p></Empty>
      : loading && assets === undefined
        ? <Loading label="正在读取设计资产…" />
        : error
          ? <div className="twb-alert" role="alert"><strong>设计资产读取失败</strong><span>{error}</span><button type="button" onClick={() => { void load() }}>重试</button></div>
          : !assets?.length
            ? <Empty title="还没有已批准的 UI 设计基线"><p>在工作任务详情的「UI 设计」区登记版本、提交评审并批准后，会出现在这里。</p><button onClick={() => navigate('work-center')}>去工作任务</button></Empty>
            : <div className="twb-ui-design-table-wrap">
              <table className="twb-ui-design-table">
                <caption>已批准设计基线</caption>
                <thead><tr><th>设计 / 版本</th><th>工作任务</th><th>状态</th><th>Manifest</th><th>UI 验收</th><th>项目索引</th><th>更新于</th></tr></thead>
                <tbody>{assets.map(asset => <tr key={asset.artifactId}>
                  <td><strong>{asset.designId}</strong><small>v{asset.designVersion} · Artifact v{asset.artifactVersion}</small></td>
                  <td><button type="button" onClick={() => { store.setViewFilter('work-center', { query: asset.workId }); navigate('work-center') }}>{asset.workTitle || '打开工作'}</button><small>{asset.workId}</small></td>
                  <td><Badge tone="green">已批准</Badge></td>
                  <td><code>{asset.manifestChecksum ? asset.manifestChecksum.slice(0, 12) : '未记录'}</code></td>
                  <td>{asset.qaResult ? <Badge tone={qaTones[asset.qaResult] ?? 'gray'}>{qaLabels[asset.qaResult] ?? asset.qaResult}</Badge> : <span className="twb-muted">未验收</span>}</td>
                  <td>{asset.promoted ? <Badge tone="green">已晋升</Badge> : <Badge tone="gray">未晋升</Badge>}</td>
                  <td>{formatTime(asset.updatedAt)}</td>
                </tr>)}</tbody>
              </table>
            </div>}
  </section>
}
