import React, { useEffect, useRef, useState } from 'react'
import type { PromptSections, PromptStateView, SavePromptsInput } from '../shared/api.ts'
import {
  PROMPT_SECTION_MAX, PROMPT_SOURCE_LABEL, promptHistoryRows, promptLengthError, promptSavePlan, promptSectionRows,
} from '../../client/agentCenter.ts'
import { formatTime } from '../../client/ui.tsx'

/**
 * 团队提示词编辑器（Agent 中心 · 团队与规则 · 通用带，twb-* 样式）。
 *
 * 提示词是**工作区级**配置：所有项目共用一份。保存生成不可变版本（`revision` 递增），
 * 必须带 `baseRevision`；Host 发现过期直接拒绝并保留草稿，不覆盖他人版本。
 */

export interface TeamPromptEditorProps {
  state?: PromptStateView
  loading: boolean
  error?: string
  saving: boolean
  saveError?: string
  onReload: () => void
  onSave: (input: SavePromptsInput) => Promise<void>
}

const EMPTY: PromptSections = { communication: '', ticketScope: '', delivery: '' }

export function TeamPromptEditor({ state, loading, error, saving, saveError, onReload, onSave }: TeamPromptEditorProps) {
  const [draft, setDraft] = useState<PromptSections>(() => ({ ...(state?.current.sections ?? EMPTY) }))
  const [discarded, setDiscarded] = useState(0)
  // 首次拿到服务端快照时直接采用它：此时草稿还是空占位，不能算「用户未保存修改」。
  const hydrated = useRef(false)

  useEffect(() => {
    if (!state) return
    if (!hydrated.current) {
      hydrated.current = true
      setDraft({ ...state.current.sections })
      return
    }
    setDraft(current => {
      const { dirty } = promptSavePlan(current, state)
      return dirty ? current : { ...state.current.sections }
    })
  }, [state, discarded])

  const plan = promptSavePlan(draft, state)
  const lengthError = promptLengthError(draft)
  const blocked = loading || Boolean(error) || !state || Boolean(lengthError)
  const history = promptHistoryRows(state)

  const save = async (): Promise<void> => {
    if (blocked || saving || !plan.dirty) return
    await onSave(plan.input)
  }

  return <div className="twb-agent-prompts">
    <p className="twb-muted">
      工作区级 · 所有项目共用；保存生成新版本，派发时读取当前版本，不打断运行中的 Session。
      {state && <> 当前 v{state.current.revision} · 来源 {PROMPT_SOURCE_LABEL[state.current.source] || state.current.source} · {formatTime(state.current.createdAt)}</>}
    </p>
    {loading && <p className="twb-muted" role="status">正在读取团队提示词…</p>}
    {!loading && error && <div className="twb-alert" role="alert">
      <strong>提示词读取失败</strong><span>{error}</span><button onClick={onReload}>重新读取</button>
    </div>}
    {saveError && <div className="twb-alert" role="alert"><strong>保存未完成</strong><span>{saveError}</span></div>}
    {state?.defaultChanged.changed && <p className="twb-agent-warn" role="status">内置默认文本已更新；保存后生成的新版本会替换当前默认，旧版本保留只读。</p>}
    {plan.dirty && <p className="twb-agent-dirty" role="status">
      有未保存修改 · 离开本页或切换项目会丢弃。
      <button onClick={() => { setDraft(state ? { ...state.current.sections } : EMPTY); setDiscarded(value => value + 1) }}>放弃修改</button>
    </p>}

    <div className="twb-agent-prompt-sections">
      {promptSectionRows(draft).map(row => <label key={row.key} className="twb-field">
        <span>{row.label}<small className="twb-muted"> {row.text.length}/{PROMPT_SECTION_MAX}</small></span>
        <textarea rows={3} aria-label={row.label} value={row.text} disabled={saving}
          onChange={event => setDraft(current => ({ ...current, [row.key]: event.target.value }))} />
        {!row.text.trim() && <small className="twb-muted">（空）该段不会插入 Worker 提示词。</small>}
      </label>)}
    </div>
    {lengthError && <p className="twb-agent-warn" role="alert">{lengthError}</p>}
    <div className="twb-inline-actions">
      <button className="twb-primary" aria-busy={saving || undefined} disabled={blocked || saving || !plan.dirty} onClick={() => { void save() }}>
        {saving ? '正在保存…' : '保存提示词'}
      </button>
      <button disabled={!plan.dirty || saving} onClick={() => { setDraft(state ? { ...state.current.sections } : EMPTY); setDiscarded(value => value + 1) }}>放弃修改</button>
    </div>
    {history.length > 0 && <details className="twb-agent-history">
      <summary>最近 {history.length} 个版本</summary>
      <ul className="twb-plain-list">{history.map(version => <li key={version.revision}>
        <code>v{version.revision}</code> · {PROMPT_SOURCE_LABEL[version.source] || version.source} · {formatTime(version.createdAt)}
      </li>)}</ul>
    </details>}
  </div>
}
