import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FilePlus2, X } from 'lucide-react'
import type { ModuleRow, ProductDocsModule, ProductDocsView, RequirementRow } from '../../shared/api.js'
import { REQUIREMENT_INTENT_MIN, matchDuplicateRequirements, requirementTask, type RequirementMode } from '../requirementTasks.js'
import { productDocsView } from '../store.js'
import { ModuleSelect, governanceModules } from './ModuleSelect.js'
import { productDocHandoff } from './ProductDocs.js'
import { Field, type ModuleProps } from '../ui.js'

export interface RequirementDraft {
  mode: RequirementMode
  moduleId: string
  moduleIsNew: boolean
  intent: string
  risk: string
  source: string
}

/** 新建模块用这个哨兵值，避免和真实中文模块名冲突。 */
const NEW_MODULE = '#new'

export interface RequirementFormInitial extends Partial<RequirementDraft> {
  mode: RequirementMode
  requirementIds?: string[]
}

/** 新建需求草稿的模块文档门槛：缺失/机检 error 阻塞；草稿/待同步只提示。 */
export interface RequirementDocGate {
  blocked: boolean
  warning: boolean
  reason: string
  doc?: ProductDocsModule
}

export function requirementDocGate(moduleId: string, docs?: ProductDocsView): RequirementDocGate {
  if (!moduleId.trim()) return { blocked: false, warning: true, reason: '未指定目标模块，无法检查产品文档门槛；Agent 必须先判断归属并核对模块文档。' }
  if (!docs || !docs.available) return { blocked: false, warning: true, reason: '产品文档状态待确认；提交后 Agent 必须先核对模块文档。' }
  const doc = docs.modules.find(item => item.moduleId === moduleId)
  if (!doc) return { blocked: false, warning: true, reason: `新模块「${moduleId}」还没有产品文档；Agent 必须先建立模块文档再落需求。` }
  if (!doc.exists || doc.state === 'missing') return { blocked: true, warning: false, reason: `模块「${doc.name || moduleId}」还没有产品文档，先写文档再提交需求。`, doc }
  if (doc.state === 'invalid' || doc.issues.some(issue => issue.level === 'error')) return { blocked: true, warning: false, reason: `模块「${doc.name || moduleId}」产品文档机检有 error，先修复再提交需求。`, doc }
  if (doc.status === 'draft' || doc.status === 'reviewing' || doc.state === 'draft') return { blocked: false, warning: true, reason: '该模块产品文档尚未评审；可以先写需求草稿，启用前需完成文档评审。', doc }
  if (doc.state === 'stale') return { blocked: false, warning: true, reason: '该模块产品文档待同步；可以先写需求草稿，启用前需同步文档。', doc }
  return { blocked: false, warning: false, reason: '', doc }
}

/** 启用需求比新建草稿更严格：模块文档必须已经进入基线（active）。 */
export function requirementActivationDocGate(moduleId: string, docs?: ProductDocsView): RequirementDocGate {
  const base = requirementDocGate(moduleId, docs)
  if (base.blocked) return base
  if (!base.doc) return { blocked: true, warning: false, reason: '模块产品文档状态待确认，先确认基线文档再启用需求。' }
  if (base.doc.status !== 'active') return { blocked: true, warning: false, reason: '该模块产品文档尚未进入基线（active），完成评审并发布后再启用需求。', doc: base.doc }
  if (base.warning) return { ...base, blocked: false, warning: true }
  return { ...base, blocked: false, warning: false }
}

export function RequirementForm({ state, onAgent, onClose, initial }: Pick<ModuleProps, 'state' | 'onAgent'> & { onClose: () => void; initial: RequirementFormInitial }) {
  // 目标模块只列 requirements.yaml 声明过的模块（含已声明但零需求的模块）。
  const declarations: readonly ModuleRow[] = governanceModules(state.assets?.modules || [])
  const requirements: readonly RequirementRow[] = state.assets?.requirements || []
  const [draft, setDraft] = useState<RequirementDraft>(() => ({ mode: initial.mode, moduleId: initial.moduleId || '', moduleIsNew: false, intent: initial.intent || '', risk: initial.risk || 'medium', source: initial.source || '' }))
  const [newModule, setNewModule] = useState('')
  const element = useRef<HTMLDivElement>(null)
  const frozen = draft.mode === 'review'
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = element.current
    ;(node?.querySelector<HTMLElement>('select, textarea, input') || node?.querySelector<HTMLElement>('button'))?.focus()
    return () => previous?.focus()
  }, [])
  const moduleOptions = useMemo(() => declarations.map(row => row.id), [declarations])
  // 修订/变更模式的目标需求本身不算重复：否则「完善此需求」会把自己列进「可能重复」。
  const scopedIds = useMemo(() => new Set(initial.requirementIds || []), [initial.requirementIds])
  const duplicates = useMemo(() => matchDuplicateRequirements(draft.intent, requirements).filter(row => !scopedIds.has(row.id)), [draft.intent, requirements, scopedIds])
  const resolvedModule = draft.moduleIsNew ? newModule.trim() : draft.moduleId
  const docs = productDocsView(state)
  const gate = requirementDocGate(resolvedModule, docs)
  const intentReady = draft.intent.trim().length >= REQUIREMENT_INTENT_MIN
  // 模块可选：只有「新建模块」必须填名称，其余由 Agent 判断归属；意图仍是必填。
  const ready = intentReady && !(draft.moduleIsNew && !newModule.trim()) && !gate.blocked
  const title = draft.mode === 'create' ? '写需求' : draft.mode === 'refine' ? '完善此需求' : '发起需求变更/评审'
  const buildTask = () => requirementTask({
      mode: draft.mode,
      moduleId: resolvedModule,
      moduleIsNew: draft.moduleIsNew,
      intent: draft.intent.trim(),
      risk: draft.risk,
      source: draft.source.trim(),
      moduleOptions,
      existingRequirementIds: requirements.map(row => row.id),
      duplicateCandidates: duplicates,
      requirementIds: initial.requirementIds,
  })
  const submit = () => {
    if (!ready) return
    onAgent(buildTask())
    onClose()
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div ref={element} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    if (event.key === 'Tab') {
      const focusable = element.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled)')
      const first = focusable?.[0]; const last = focusable?.[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}>
    <div className="twb-project-heading"><div><h2><FilePlus2 size={18} />{title}</h2><p>{frozen ? '已启用的需求正文不可修改；本次准备评审材料与变更建议，不修改正文。' : draft.mode === 'refine' ? `针对 ${(initial.requirementIds || []).join('、') || '已选需求'} 发起修订建议：写清要改什么、期望与边界；不会新建需求，落库前需人工确认。` : '填写一句话意图；目标模块可留空，由 Agent 按模块索引判断归属。其余字段也可留空，由 Agent 澄清。'}</p></div><button aria-label="关闭需求录入" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="目标模块（可选，留空由 Agent 判断归属）">
        <ModuleSelect modules={declarations} value={draft.moduleIsNew ? NEW_MODULE : draft.moduleId} onChange={value => setDraft(current => ({ ...current, moduleId: value === NEW_MODULE ? '' : value, moduleIsNew: value === NEW_MODULE }))} ariaLabel="目标模块" emptyLabel="不指定，由 Agent 判断归属" allowNew />
      </Field>
      {draft.moduleIsNew && <Field title="新模块名称"><input aria-label="新模块名称" autoFocus value={newModule} placeholder="中文业务名，例如：结算对账 或 项目管理/结算对账" onChange={event => setNewModule(event.target.value)} /></Field>}
      <Field title="一句话意图（必填，至少 10 字）">
        <textarea aria-label="一句话意图" rows={3} maxLength={2000} value={draft.intent} placeholder={draft.mode === 'refine' ? '现状是什么、要改成什么、怎么算做对了' : '谁，在什么条件下，要做什么，怎么算做对了'} onChange={event => { const intent = event.target.value; setDraft(current => ({ ...current, intent })) }} /><small className="twb-muted" role="status">{draft.intent.length}/2000{!intentReady ? ` · 还差 ${Math.max(0, REQUIREMENT_INTENT_MIN - draft.intent.trim().length)} 字` : ''}</small>
      </Field>
      <div className="twb-form-grid">
        <Field title="风险级别"><select aria-label="风险级别" value={draft.risk} onChange={event => setDraft(current => ({ ...current, risk: event.target.value }))}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></Field>
        <Field title="来源依据（可选）"><input aria-label="来源依据" value={draft.source} placeholder="实测记录、文档路径、URL 或确认记录" onChange={event => setDraft(current => ({ ...current, source: event.target.value }))} /></Field>
      </div>
      {!!duplicates.length && <div className="twb-req-duplicate" role="status"><strong>可能重复</strong>{duplicates.map(row => <p key={row.id}><code>{row.id}</code> {row.title}</p>)}<small>先确认是否需要合并；确需新建时也请在意图里说明区别。</small></div>}
      {!!gate.reason && <div className={gate.blocked ? 'twb-alert' : 'twb-req-duplicate'} role={gate.blocked ? 'alert' : 'status'}><strong>{gate.blocked ? '先写产品文档' : '产品文档门槛提示'}</strong><p>{gate.reason}</p>{gate.doc && <button type="button" onClick={() => { onAgent(productDocHandoff(gate.doc as ProductDocsModule, requirements)); onClose() }}>{gate.blocked ? '先写该模块产品文档' : '更新/评审产品文档'}</button>}</div>}
      <details className="twb-req-preview"><summary>查看任务说明</summary><p className="twb-muted">提交后可在任务对话框中修改并发送；下面是本次要发送的目标与期望。</p><p className="twb-preserve">{buildTask().objective}</p>{!!buildTask().expected?.length && <ul>{buildTask().expected?.map((line, index) => <li key={index}>{line}</li>)}</ul>}</details>
    </div>
    <div className="twb-project-actions"><button onClick={onClose}>返回</button><button className="twb-primary" disabled={!ready} title={!ready ? (gate.blocked ? gate.reason : !intentReady ? `一句话意图至少 ${REQUIREMENT_INTENT_MIN} 个字，当前 ${draft.intent.trim().length} 个` : '先填写新模块名称') : undefined} onClick={submit}>{draft.mode === 'refine' ? '交给需求 Agent 修订' : '交给需求 Agent'}</button></div>
  </div></div>
}
