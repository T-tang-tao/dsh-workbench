import React, { useState } from 'react'
import { GitPullRequest, X } from 'lucide-react'
import type { CollaborationRepoView } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { Field, dialogKeys, useDialogFocus } from '../ui.js'

/** 人工确认后创建 GitHub PR；不合并。 */
export function CreatePrDialog({ store, repo, baseline, onClose }: {
  store: WorkbenchStore
  repo: CollaborationRepoView
  baseline: string
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [title, setTitle] = useState(`docs: ${repo.branch}`)
  const [body, setBody] = useState(`## 变更范围\n\n- 分支：${repo.branch}\n- 基线：${baseline}\n- 由开发工作台创建\n\n## 合并前确认\n\n- [ ] 产品文档已评审\n- [ ] 测试计划已评审\n- [ ] 测试证据已核验\n`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.createPullRequest(title.trim(), body)
      if (result.ok) onClose()
      else setError(result.error || 'PR 创建未完成')
    } finally {
      setBusy(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="创建 PR" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitPullRequest size={18} />创建 PR</h2><p>{repo.branch} → {baseline} · 仅创建，不合并</p></div><button aria-label="关闭创建 PR" onClick={onClose}><X size={17} /></button></div>
      <p className="twb-muted">需要本机已安装 gh 并完成 gh auth login；分支必须已推送到 origin。合并前仍需人工确认产品文档评审、测试计划与证据。</p>
      <Field title="PR 标题（必填）"><input aria-label="PR 标题" value={title} onChange={event => setTitle(event.target.value)} /></Field>
      <Field title="PR 正文"><textarea aria-label="PR 正文" rows={8} value={body} onChange={event => setBody(event.target.value)} /></Field>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!title.trim() || busy} onClick={() => { void submit() }}>{busy ? '创建中…' : '创建 PR'}</button></div>
    </div>
  </div>
}
