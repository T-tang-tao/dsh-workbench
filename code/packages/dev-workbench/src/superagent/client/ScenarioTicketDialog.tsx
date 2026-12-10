import React, { useEffect, useRef, useState } from 'react'
import { scenarioRegistry } from '../../scenarios/builtins.ts'
import type { CreateTicketInput, ScenarioSourceKind, ScenarioSourceOption, ScenarioTicketPreview } from '../shared/api.ts'
import { STAGE_LABEL } from './labels.ts'
import type { SuperagentStore } from './store.ts'

const SOURCE_LABELS: Record<ScenarioSourceKind, string> = {
  requirement: '需求', proposal: '方案', defect: '缺陷', test_report: '测试报告',
}
const KIND_LABELS: Record<string, string> = {
  requirement: '需求研发', document: '产品文档', 'ui-design': 'UI 设计',
  refactor: '重构', feature: '产品功能开发', bug: '小修', defect: '缺陷修复', config: '配置变更',
  'test-design': '测试设计', automation: '测试自动化开发', 'test-run': '测试执行',
  change: '变更分析', 'release-plan': '发布计划',
}
const scenarios = scenarioRegistry.list()
const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason)

export function ScenarioTicketDialog({ projectId, projectName, store, onClose, onCreated }: {
  projectId: string
  projectName: string
  store: SuperagentStore
  onClose: () => void
  onCreated: (ticketId: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [requestId] = useState(() => globalThis.crypto.randomUUID())
  const [scene, setScene] = useState('')
  const [kind, setKind] = useState('')
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [sourceKind, setSourceKind] = useState<ScenarioSourceKind | ''>('')
  const [sourceId, setSourceId] = useState('')
  const [sources, setSources] = useState<ScenarioSourceOption[]>([])
  const [sourceLoading, setSourceLoading] = useState(false)
  const [sourceError, setSourceError] = useState('')
  const [stepScopes, setStepScopes] = useState<Record<string, string>>({})
  const [checked, setChecked] = useState<{ key: string; preview: ScenarioTicketPreview }>()
  const [pending, setPending] = useState<'preview' | 'create'>()
  const [error, setError] = useState('')

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    setSources([])
    setSourceError('')
    if (!sourceKind) { setSourceLoading(false); return }
    setSourceLoading(true)
    void store.scenarioSources(projectId, sourceKind).then(items => {
      if (active) setSources(items)
    }).catch(reason => {
      if (active) setSourceError(errorText(reason))
    }).finally(() => { if (active) setSourceLoading(false) })
    return () => { active = false }
  }, [projectId, sourceKind, store])

  const revision = sources.find(item => item.assetId === sourceId.trim())?.revision
  const input: CreateTicketInput = {
    projectId, title: title.trim(), goal: goal.trim(), requestId, autonomy: 'confirm',
    scenarioEntry: scene, kind,
    acceptance: acceptance.split('\n').map(text => text.trim()).filter(Boolean).map(text => ({ text })),
    ...(sourceKind ? { scenarioSource: { assetType: sourceKind, assetId: sourceId.trim(), revision } } : {}),
    ...(Object.keys(stepScopes).length ? { scenarioStepIds: stepScopes } : {}),
  }
  const key = JSON.stringify(input)
  const matching = checked?.key === key ? checked.preview : undefined
  const ready = Boolean(scene && kind && input.title && input.goal && input.acceptance?.length
    && (!sourceKind || sourceId.trim() && !sourceLoading && !sourceError))
  const clearPreview = (): void => { setChecked(undefined); setStepScopes({}); setError('') }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (pending || !ready) return
    setError('')
    const confirmation = matching?.confirmation
    setPending(confirmation ? 'create' : 'preview')
    try {
      if (confirmation) {
        const ticket = await store.createFromDraft({ ...input, scenarioConfirmation: confirmation })
        onCreated(ticket.ticketId)
      } else {
        setChecked({ key, preview: await store.previewScenarioTicket(input) })
      }
    } catch (reason) {
      setChecked(undefined)
      setError(errorText(reason))
    } finally { setPending(undefined) }
  }

  return (
    <dialog ref={dialog} className="sa-run-center sa-scenario-dialog" aria-labelledby="sa-scenario-title"
      onCancel={event => { event.preventDefault(); if (!pending) onClose() }}>
      <form onSubmit={event => void submit(event)}>
        <h2 id="sa-scenario-title">新建场景任务</h2>
        <p className="sa-muted">{projectName}</p>
        <fieldset disabled={Boolean(pending)}>
          <label className="sa-field"><span>场景</span>
            <select required value={scene} onChange={event => {
              const next = event.target.value
              setScene(next)
              setKind(scenarioRegistry.get(next)?.launch?.defaultWorkflowKind ?? '')
              clearPreview()
            }}>
              <option value="">选择场景</option>
              {scenarios.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="sa-field"><span>任务类型</span>
            <select required value={kind} onChange={event => { setKind(event.target.value); clearPreview() }}>
              {(scenarioRegistry.get(scene)?.capabilities?.workflowKinds ?? []).filter(value => value !== 'technical-audit')
                .map(value => <option key={value} value={value}>{KIND_LABELS[value] ?? value}</option>)}
            </select>
          </label>
          <label className="sa-field"><span>标题</span><input required value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label className="sa-field"><span>目标</span><textarea required rows={3} value={goal} onChange={event => setGoal(event.target.value)} /></label>
          <label className="sa-field"><span>验收标准（每行一项）</span><textarea required rows={3} value={acceptance} onChange={event => setAcceptance(event.target.value)} /></label>
          <label className="sa-field"><span>来源类型</span>
            <select value={sourceKind} onChange={event => {
              setSourceKind(event.target.value as ScenarioSourceKind | '')
              setSourceId('')
              clearPreview()
            }}>
              <option value="">无来源</option>
              {Object.entries(SOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {sourceKind && (
            <label className="sa-field"><span>来源编号</span>
              <input list="sa-scenario-sources" required value={sourceId} onChange={event => setSourceId(event.target.value)} />
              <datalist id="sa-scenario-sources">
                {sources.map(item => <option key={item.assetId} value={item.assetId}>{item.title}</option>)}
              </datalist>
            </label>
          )}
          {sourceLoading && <p role="status">读取项目来源…</p>}
          {sourceError && <p role="alert" className="sa-app-error">{sourceError}</p>}
          {checked && (
            <section aria-label="任务计划预览">
              <h3>任务计划</h3>
              <p>所需场景：{checked.preview.requiredScenarioIds.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')}</p>
              {checked.preview.diagnostics.map((item, index) => <p key={`${item.code}:${index}`}>{item.message}</p>)}
              <ol>
                {checked.preview.steps?.map(step => (
                  <li key={step.stepId}>
                    <label className="sa-field">
                      <span>{checked.preview.kind === 'test-design' && step.stage === 'testing' ? '测试设计' : STAGE_LABEL[step.stage]} · {step.title} · {step.agentId}</span>
                      <select value={stepScopes[step.stepId] ?? ''} onChange={event => {
                        const value = event.target.value
                        setStepScopes(previous => {
                          const next = { ...previous }
                          if (value) next[step.stepId] = value
                          else delete next[step.stepId]
                          return next
                        })
                      }}>
                        <option value="">沿用主场景</option>
                        {scenarios.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                  </li>
                ))}
              </ol>
              {!matching && <p role="status">表单已变化，请重新预览。</p>}
            </section>
          )}
        </fieldset>
        {error && <p className="sa-app-error" role="alert">{error}</p>}
        <div className="sa-recent-actions">
          <button className="sa-btn" type="button" onClick={onClose} disabled={Boolean(pending)}>取消</button>
          <button className="sa-btn primary" type="submit" disabled={!ready || Boolean(pending) || matching?.resolution === 'blocked'}>
            {pending === 'preview' ? '预览中…' : pending === 'create' ? '建单中…' : matching?.confirmation ? '确认计划并建单' : '预览计划'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
