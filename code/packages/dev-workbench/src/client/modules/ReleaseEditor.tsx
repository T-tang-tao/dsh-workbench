import React, { useState } from 'react'
import { X } from 'lucide-react'
import type { RequirementRow } from '../../shared/api.js'
import type { ReleaseDraft } from '../release-editor.js'
import { dialogKeys, useDraftClose, useDialogFocus } from '../ui.js'

export function ReleaseEditor({ draft, requirements, owners, errors, saving, editing, onChange, onSave, onCancel }: {
  draft: ReleaseDraft
  requirements: readonly RequirementRow[]
  /** 需求 → 其他版本名；用于单版本归属提示，当前版本的需求不在此表。 */
  owners: ReadonlyMap<string, string>
  errors: readonly string[]
  saving: boolean
  /** 编辑已有版本时 release_id 只读，避免改 ID 变成覆盖另一个版本。 */
  editing: boolean
  onChange: (draft: ReleaseDraft) => void
  onSave: () => void
  onCancel: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [query, setQuery] = useState('')
  const set = (patch: Partial<ReleaseDraft>) => onChange({ ...draft, ...patch })
  const toggle = (id: string) => onChange({
    ...draft,
    requirements: draft.requirements.some(row => row.requirementId === id)
      ? draft.requirements.filter(row => row.requirementId !== id)
      : [...draft.requirements, { requirementId: id }],
  })
  const selected = new Set(draft.requirements.map(row => row.requirementId))
  const keyword = query.trim().toLowerCase()
  const visible = keyword
    ? requirements.filter(row => `${row.id} ${row.title} ${row.module}`.toLowerCase().includes(keyword))
    : requirements
  const { close, markChanged, confirmPrompt } = useDraftClose(onCancel, saving)
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div ref={element} onChangeCapture={markChanged} className="twb-project-dialog twb-release-dialog" role="dialog" aria-modal="true" aria-label={editing ? `编辑版本 ${draft.releaseId}` : '新建版本计划'} onKeyDown={dialogKeys(element, close)}>
      <div className="twb-project-heading">
        <div>
          <h2>{editing ? `编辑版本 ${draft.releaseId}` : '新建版本计划'}</h2>
          <p>{editing ? '保存版本计划不会推进当前状态；Git 操作仍需人工确认。' : '新建计划以草稿保存；状态推进与 Git 操作仍需人工确认。'}</p>
        </div>
        <button aria-label="关闭版本编辑" disabled={saving} onClick={close}><X size={17} /></button>
      </div>

      <div className="twb-release-form">
        <section className="twb-release-fieldset">
          <h3>版本信息</h3>
          <div className="twb-form-grid">
            <label>版本 ID<input value={draft.releaseId} disabled={editing} onChange={event => set({ releaseId: event.target.value })} placeholder="例如 DEMO-REL-002" /></label>
            <label>版本名<input value={draft.name} onChange={event => set({ name: event.target.value })} /></label>
            <div className="twb-release-notes"><label>版本仓库（GitHub owner/repo）<input value={draft.repository || ''} onChange={event => set({ repository: event.target.value })} placeholder="例如 your-org/your-repo" /></label>
              <small>{draft.repositoryObserved ? `当前源码仓库：${draft.repositoryObserved}，需维护人选择并保存确认。` : '未登记或当前源码仓库无法核实；可保存计划，但不能据此执行 Git。'}</small>{draft.repositoryObserved && draft.repositoryObserved !== draft.repository && <button type="button" onClick={() => set({ repository: draft.repositoryObserved })}>使用当前源码仓库</button>}</div>
            <label>目标分支<input value={draft.targetBranch} onChange={event => set({ targetBranch: event.target.value })} /></label>
            <label>基线分支<input value={draft.baselineBranch} onChange={event => set({ baselineBranch: event.target.value })} /></label>
            <label>测试资产分支<input value={draft.testAssetBranch} onChange={event => set({ testAssetBranch: event.target.value })} /></label>
            <label>负责人<input value={draft.owner} onChange={event => set({ owner: event.target.value })} /></label>
            <label>计划日期<input type="date" value={draft.plannedAt} onChange={event => set({ plannedAt: event.target.value })} /></label>
            <label className="twb-release-notes">备注<textarea rows={2} value={draft.notes} onChange={event => set({ notes: event.target.value })} /></label>
          </div>
        </section>

        <section className="twb-release-fieldset">
          <div className="twb-release-field-head">
            <h3>需求集合 <span className="twb-muted">{draft.requirements.length} 条已选</span></h3>
            <input className="twb-release-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索需求 ID、标题或模块" aria-label="搜索需求" />
          </div>
          <div className="twb-release-requirements">
            <div className="twb-release-requirements-grid">
              {visible.map(row => {
                const owner = owners.get(row.id)
                const checked = selected.has(row.id)
                return <label key={row.id} className={`twb-check${owner && !checked ? ' twb-check-owned' : ''}`}>
                  <input type="checkbox" checked={checked} disabled={Boolean(owner) && !checked} onChange={() => toggle(row.id)} />
                  <span><strong>{row.id}</strong>{row.title}{row.module ? <small>{row.module}</small> : null}{owner ? <small className="twb-tone-amber">已被版本 {owner} 使用</small> : null}</span>
                </label>
              })}
            </div>
            {!visible.length ? <p className="twb-muted">{requirements.length ? '没有匹配的需求。' : '当前项目还没有需求；先到「需求」页录入。'}</p> : null}
          </div>
        </section>

        {errors.length ? <div className="twb-asset-warnings" role="alert"><strong>无法保存</strong><ul>{errors.map(message => <li key={message}>{message}</li>)}</ul></div> : null}
      </div>

      {confirmPrompt}

      <div className="twb-project-actions">
        <button disabled={saving} onClick={close}>取消</button>
        <button className="twb-primary" disabled={saving} onClick={onSave}>{saving ? '正在保存…' : editing ? '保存版本计划' : '保存草稿'}</button>
      </div>
    </div>
  </div>
}
