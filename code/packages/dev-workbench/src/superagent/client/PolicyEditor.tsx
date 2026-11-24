import React, { useEffect, useId, useRef, useState } from 'react'
import type { AgentView, ProjectPolicy, WorkspaceCapabilities } from '../shared/api.ts'
import {
  AUTONOMY_OPTIONS, POLICY_DELIVERY_FLAGS, POLICY_FLAGS, POLICY_NUMBERS, POLICY_REVIEW_MODES, REVIEW_MODE_OPTIONS,
  policyNumberError, policySavePayload, reviewAgent, unavailableReviewModes,
} from './policy.ts'

/**
 * 项目策略编辑器（工作台「Agent 中心 · 团队与规则」页面用，twb-* 样式）。
 *
 * 与看板 `PolicyDialog` 共用 `policy.ts` 里的字段清单、选项与纯函数：两个表单的字段集合由
 * 同一批常量驱动，校验（Reviewer 绑定、数值范围）与保存载荷（含 `expectedRevision`）只有一份。
 * 与 Host 的 CAS 语义一致：保存必须带当前 revision，冲突由调用方显示原文并重读。
 */

export interface PolicyEditorProps {
  policy?: ProjectPolicy
  loading: boolean
  loadError?: string
  capabilities?: WorkspaceCapabilities
  agents: AgentView[]
  saving: boolean
  error?: string
  savedRevision?: number
  /** 保存成功后由调用方刷新快照；编辑器只负责收集草稿。 */
  onSave: (patch: Partial<ProjectPolicy>, expectedRevision: number) => Promise<void>
  onReload: () => void
}

export function PolicyEditor({
  policy, loading, loadError, capabilities, agents, saving, error, savedRevision, onSave, onReload,
}: PolicyEditorProps) {
  const [draft, setDraft] = useState<ProjectPolicy | undefined>(policy)
  const [discarded, setDiscarded] = useState(0)
  const baseline = useRef(policy)
  const group = useId()

  // 快照变化时：有未保存修改就保留草稿（冲突重读后仍需人工确认），否则跟随服务端。
  useEffect(() => {
    const previous = baseline.current
    if (!previous || !policy) { setDraft(policy); baseline.current = policy; return }
    setDraft(current => {
      if (!current) return policy
      const dirty = Object.keys(policySavePayload(current, previous).patch).length > 0
      return dirty ? current : policy
    })
    baseline.current = policy
  }, [policy, discarded])

  const dirty = Boolean(draft && policy && Object.keys(policySavePayload(draft, policy).patch).length > 0)
  const blockedReviews = draft ? unavailableReviewModes(draft, agents) : []
  const numberError = draft ? policyNumberError(draft) : undefined
  const blocked = loading || Boolean(loadError) || !policy || !draft || blockedReviews.length > 0 || Boolean(numberError)
  const patch = (next: Partial<ProjectPolicy>): void => setDraft(current => current ? { ...current, ...next } : current)

  const save = async (): Promise<void> => {
    if (!draft || !policy || blocked || saving) return
    const { patch: payload, expectedRevision } = policySavePayload(draft, policy)
    if (Object.keys(payload).length === 0) return
    await onSave(payload, expectedRevision)
  }

  return <div className="twb-agent-policy">
    <p className="twb-muted">只读版本 {policy?.revision ?? '—'}；保守留白优先——读不到策略时禁止保存，避免用默认值覆盖项目配置。</p>
    {loading && <p className="twb-muted" role="status">正在读取项目策略…</p>}
    {!loading && loadError && <div className="twb-alert" role="alert">
      <strong>策略读取失败</strong><span>{loadError}</span><button onClick={onReload}>重新读取</button>
    </div>}
    {error && <div className="twb-alert" role="alert"><strong>保存未完成</strong><span>{error}</span></div>}
    {dirty && <p className="twb-agent-dirty" role="status">
      有未保存修改 · 离开本页或切换项目会丢弃。
      <button onClick={() => { setDraft(policy); setDiscarded(value => value + 1) }}>放弃修改</button>
    </p>}

    {draft && policy && <fieldset className="twb-agent-group" disabled={saving}>
      <legend>推进与审核</legend>
      <div className="twb-agent-options">
        {AUTONOMY_OPTIONS.map(option => <label key={option.value} className={`twb-agent-option ${draft.autonomy === option.value ? 'selected' : ''}`}>
          <input type="radio" name={`${group}-autonomy`} checked={draft.autonomy === option.value}
            onChange={() => patch({ autonomy: option.value })} />
          <span><strong>{option.label}</strong><em>{option.hint}</em></span>
        </label>)}
      </div>
      <div className="twb-agent-options">
        {POLICY_REVIEW_MODES.map(item => {
          const reviewer = reviewAgent(item, agents)
          return <fieldset key={item.key} className="twb-agent-review">
            <legend>{item.label}<code>{item.agentId} · {item.preset} · read-only</code></legend>
            {REVIEW_MODE_OPTIONS.map(option => <label key={option.value}>
              <input type="radio" name={`${group}-${item.key}`} checked={draft[item.key] === option.value}
                onChange={() => patch({ [item.key]: option.value } as Partial<ProjectPolicy>)} />
              <span>{option.label}</span>
            </label>)}
            <p className={reviewer ? 'twb-muted' : 'twb-agent-warn'}>
              {reviewer ? `已绑定 · ${reviewer.name}` : '未绑定 · 请启用固定 Reviewer 或改为人工启动'}
            </p>
          </fieldset>
        })}
      </div>
      <div className="twb-agent-flags">
        {POLICY_FLAGS.map(item => <label key={item.key} className="twb-agent-flag">
          <input type="checkbox" checked={Boolean(draft[item.key])} onChange={event => patch({ [item.key]: event.target.checked } as Partial<ProjectPolicy>)} />
          <span><strong>{item.label}</strong><em>{item.hint}</em></span>
        </label>)}
        {POLICY_DELIVERY_FLAGS.map(item => <label key={item.key} className="twb-agent-flag">
          <input type="checkbox" checked={Boolean(draft[item.key])} onChange={event => patch({ [item.key]: event.target.checked } as Partial<ProjectPolicy>)} />
          <span><strong>{item.label}</strong><em>{item.hint}</em></span>
        </label>)}
        <label className="twb-agent-flag" aria-disabled="true">
          <input type="checkbox" checked={false} disabled />
          <span><strong>自动推送</strong><em>{capabilities?.autoPush ? '运行期已接入' : '未接入：Host 拒绝启用'}</em></span>
        </label>
        <label className="twb-agent-flag" aria-disabled="true">
          <input type="checkbox" checked={false} disabled />
          <span><strong>自动合并</strong><em>{capabilities?.autoMerge ? '运行期已接入' : '未接入：Host 拒绝启用'}</em></span>
        </label>
      </div>
    </fieldset>}

    {draft && <fieldset className="twb-agent-group" disabled={saving}>
      <legend>运行上限</legend>
      <div className="twb-agent-numbers">
        {POLICY_NUMBERS.map(item => <label key={item.key} className="twb-field">
          <span>{item.label}</span>
          <input type="number" min={item.min} max={item.max} value={String(draft[item.key] ?? '')}
            aria-label={item.label}
            onChange={event => patch({ [item.key]: Number(event.target.value) } as Partial<ProjectPolicy>)} />
          <small className="twb-muted">{item.hint}（{item.min}–{item.max}）</small>
        </label>)}
      </div>
      <p className="twb-muted">模型路由未接入：当前会话创建接口没有模型参数，本页不提供假下拉框。</p>
    </fieldset>}

    {blockedReviews.length > 0 && <p className="twb-agent-warn" role="alert">
      {blockedReviews.map(item => `${item.label}自动派发当前不可生效：先启用固定 Reviewer 或改为人工启动`).join('；')}
    </p>}
    {numberError && <p className="twb-agent-warn" role="alert">{numberError}</p>}
    {savedRevision !== undefined && !dirty && <p className="twb-muted" role="status">已保存 revision {savedRevision}；保存会立即作用于本项目进行中的任务。</p>}
    <div className="twb-inline-actions">
      <button className="twb-primary" aria-busy={saving || undefined} disabled={!dirty || blocked || saving} onClick={() => { void save() }}>
        {saving ? '正在保存…' : '保存策略'}
      </button>
      <button disabled={!dirty || saving} onClick={() => { setDraft(policy); setDiscarded(value => value + 1) }}>放弃修改</button>
    </div>
  </div>
}
