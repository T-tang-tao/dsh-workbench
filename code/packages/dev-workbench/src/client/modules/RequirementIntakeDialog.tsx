import React, { useState } from 'react'
import { FileInput, X } from 'lucide-react'
import { INTAKE_DOCUMENT_MAX, INTAKE_DOCUMENT_MIN, documentIntakeTask } from '../requirementTasks.js'
import { Field, dialogKeys, useDialogFocus, type ModuleProps } from '../ui.js'

export interface RequirementIntakeRelease { releaseId: string; releaseName: string }

/** 导入产品给的整份需求文档：先由需求 Agent 转换，模块文档 active 后才保存 Draft。 */
export function RequirementIntakeDialog({ onAgent, onClose, release }: {
  onAgent: ModuleProps['onAgent']
  onClose: () => void
  release?: RequirementIntakeRelease
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [title, setTitle] = useState('')
  const [source, setSource] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState('')
  const trimmed = content.trim()
  const ready = trimmed.length >= INTAKE_DOCUMENT_MIN && trimmed.length <= INTAKE_DOCUMENT_MAX
  const submit = () => {
    if (!ready) return
    if (!title.trim()) setError('请填写文档标题，便于需求 source 追溯。')
    else {
      setError('')
      onAgent(documentIntakeTask({ title, source, content: trimmed, ...(release ? { releaseId: release.releaseId, releaseName: release.releaseName } : {}) }))
      onClose()
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-form twb-intake-dialog" role="dialog" aria-modal="true" aria-label="导入需求文档" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading">
        <div>
          <h2><FileInput size={18} />导入需求文档</h2>
          <p>{release ? `版本计划 ${release.releaseName}（${release.releaseId}）· ` : ''}粘贴产品给的整份文档；Agent 先转换、不落库。</p>
        </div>
        <button aria-label="关闭导入需求文档" onClick={onClose}><X size={17} /></button>
      </div>
      <div className="twb-req-fields">
        <div className="twb-form-grid">
          <Field title="文档标题（必填）"><input aria-label="需求文档标题" value={title} maxLength={200} placeholder="例如：订单导出需求 V1.2" onChange={event => setTitle(event.target.value)} /></Field>
          <Field title="来源（可选）"><input aria-label="需求文档来源" value={source} placeholder="文件路径、链接或产品确认记录" onChange={event => setSource(event.target.value)} /></Field>
        </div>
        <Field title={`需求文档正文（至少 ${INTAKE_DOCUMENT_MIN} 字）`}>
          <textarea aria-label="需求文档正文" rows={12} value={content} maxLength={INTAKE_DOCUMENT_MAX} placeholder="把产品给的需求文档正文粘贴到这里；保留章节、编号和原文表述，Agent 会按章节建立转换表。" onChange={event => setContent(event.target.value)} />
          <small className="twb-muted" role="status">{trimmed.length}/{INTAKE_DOCUMENT_MAX}{trimmed.length > 0 && trimmed.length < INTAKE_DOCUMENT_MIN ? ` · 还差 ${INTAKE_DOCUMENT_MIN - trimmed.length} 字` : ''}</small>
        </Field>
        <p className="twb-muted">落库顺序：Agent 先给转换表与影响模块；模块产品文档为 <code>active</code> 后才允许逐条保存 Draft 需求。文档缺失时先到文档页用「Agent 梳理产品」补齐并评审。</p>
        {error && <p className="twb-tone-red" role="alert">{error}</p>}
      </div>
      <div className="twb-project-actions">
        <button onClick={onClose}>取消</button>
        <button className="twb-primary" disabled={!ready} onClick={submit}>交给需求 Agent 转换</button>
      </div>
    </div>
  </div>
}
