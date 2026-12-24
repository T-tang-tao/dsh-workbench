import React, { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { Settings2 } from 'lucide-react'
import type { RuntimeStatus } from '../../shared/api.js'
import { errorText } from '../api.js'
import { dialogKeys, useDialogFocus } from '../ui.js'
import { RuntimeSetup } from './RuntimeSetup.js'

/** 宿主级插件配置：资产工作区与可选的 Python 高级覆盖。 */
export interface WorkbenchConfig { workspaceRoot: string; pythonExecutable: string }

/** 路径回显与写入前归一化：去首尾空白，把重复分隔符收敛成单个；UNC 前缀原样保留。
 *  只动分隔符，不改盘符、大小写与目录层级，也不做存在性校验（存在性由工作区读取报出）。
 *  理由：历史手工编辑或外部写入会在配置里留下 `D:\\Code\\...`，解析虽然可用，
 *  回显与再次保存时会把转义形态带下去。 */
export function normalizeWorkspaceRoot(value: string): string {
  const text = value.trim()
  if (!text) return ''
  const collapse = (segment: string) => segment.replace(/[\\/]{2,}/g, run => (run.includes('\\') ? '\\' : '/'))
  const unc = text.startsWith('\\\\') || text.startsWith('//')
  if (unc) return `${text.slice(0, 2)}${collapse(text.slice(2).replace(/^[\\/]+/, ''))}`
  return collapse(text)
}

/** FB-20261031-034：解释器改动后先探测可执行性，返回空串表示可以保存。
 *  值没改动时不重复探测，避免每次保存都多跑一次宿主解析。 */
export async function interpreterProblem(next: string, saved: string, probe?: (command: string) => Promise<string>): Promise<string> {
  const command = next.trim()
  if (!probe || !command || command === saved) return ''
  return probe(command)
}

/** 保存动作的可测内核：组件按钮与首次弹窗共用同一份逻辑。 */
export async function commitConnection(args: {
  form: ConfigForm<WorkbenchConfig>
  revision: number
  workspaceRoot: string
  pythonExecutable: string
  probe?: (command: string) => Promise<string>
  onSaved?: (workspaceRoot: string) => void
}): Promise<{ kind: 'success' | 'error' | 'warning'; message: string }> {
  try {
    const problem = await interpreterProblem(args.pythonExecutable, args.form.getSnapshot().value?.pythonExecutable || '', args.probe)
    if (problem) return { kind: 'error', message: problem }
    const workspaceRoot = normalizeWorkspaceRoot(args.workspaceRoot)
    const accepted = await args.form.mutate([
      { op: 'set', path: ['workspaceRoot'], value: workspaceRoot },
      { op: 'set', path: ['pythonExecutable'], value: args.pythonExecutable.trim() },
    ], args.revision)
    if (accepted) {
      args.onSaved?.(workspaceRoot)
      return { kind: 'success', message: '连接设置已保存。' }
    }
    return { kind: 'warning', message: '保存未生效，设置已刷新，请重新确认后保存。' }
  } catch (error) {
    return { kind: 'error', message: errorText(error) }
  }
}

/** 连接设置表单。 */
export function ConnectionSettings({ form, resolvedRoot, onSaved, probe, confirmMode = false, runtime, onRetryRuntime }: {
  form: ConfigForm<WorkbenchConfig>
  /** 宿主解析后的工作区绝对路径。 */
  resolvedRoot?: string
  /** 保存成功后重新读取工作区。 */
  onSaved?: (workspaceRoot: string) => void
  /** 保存前探测 Python 解释器：返回空串表示可用，否则返回中文原因。 */
  probe?: (command: string) => Promise<string>
  /** 首次弹窗语义为「接受默认值」：字段有效即可保存，不要求相对快照有改动。 */
  confirmMode?: boolean
  /** 托管 Runtime 状态；Python 解释器已不是正常配置项。 */
  runtime?: RuntimeStatus
  onRetryRuntime?: () => void
}) {
  // 服务端渲染也使用同一份配置快照。
  const state = useSyncExternalStore(listener => form.subscribe(listener), () => form.getSnapshot(), () => form.getSnapshot())
  const fieldId = useId()
  const [workspaceRoot, setRoot] = useState(() => normalizeWorkspaceRoot(state.value?.workspaceRoot ?? ''))
  const [pythonExecutable, setPython] = useState(state.value?.pythonExecutable ?? '')
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'warning'; message: string }>()
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (state.value) { setRoot(normalizeWorkspaceRoot(state.value.workspaceRoot)); setPython(state.value.pythonExecutable) }
  }, [state.value])
  const currentRoot = normalizeWorkspaceRoot(workspaceRoot)
  const savedRoot = normalizeWorkspaceRoot(state.value?.workspaceRoot ?? '')
  const dirty = !!state.value && (currentRoot !== savedRoot || pythonExecutable.trim() !== state.value.pythonExecutable)
  const editable = state.status === 'ready' && state.writable && !saving
  const canSave = editable && (dirty || confirmMode) && !!currentRoot
  function reset(): void {
    if (!state.value) return
    setRoot(normalizeWorkspaceRoot(state.value.workspaceRoot)); setPython(state.value.pythonExecutable); setFeedback(undefined)
  }
  async function save(): Promise<void> {
    if (!canSave) return
    setSaving(true); setFeedback(undefined)
    try {
      // 不存在的解释器一旦写进宿主配置，之后每次读数据都会以内部错误失败：保存前先挡住。
      setFeedback(await commitConnection({
        form, revision: state.revision ?? 0, workspaceRoot, pythonExecutable, probe, onSaved,
      }))
    } finally { setSaving(false) }
  }
  return <form className="twb-settings-form" onSubmit={event => { event.preventDefault(); void save() }}>
    <div className="twb-settings-fields">
      <div className="twb-settings-field">
        <label htmlFor={`${fieldId}-workspace`}>项目数据目录</label>
        <input id={`${fieldId}-workspace`} value={workspaceRoot} disabled={!editable} onChange={event => { setRoot(event.target.value); setFeedback(undefined) }} placeholder="包含项目清单的目录" aria-describedby={`${fieldId}-workspace-help`} autoComplete="off" spellCheck={false} required />
        <p id={`${fieldId}-workspace-help`}>项目、资料和测试记录从这里读取。</p>
        <details className="twb-identity"><summary>当前目录</summary><code>{resolvedRoot || '暂未读取'}</code></details>
      </div>
      <div className="twb-settings-field">
        <label>Python Runtime</label>
        <RuntimeSetup status={runtime} onRetry={onRetryRuntime} compact />
        <details className="twb-identity" open={!!pythonExecutable.trim()}>
          <summary>高级：使用自定义 Python 解释器</summary>
          <label htmlFor={`${fieldId}-python`}>解释器覆盖（留空使用托管 Runtime）</label>
          <input id={`${fieldId}-python`} value={pythonExecutable} disabled={!editable} onChange={event => { setPython(event.target.value); setFeedback(undefined) }} placeholder="留空即可；特殊环境再填 python 或完整路径" aria-describedby={`${fieldId}-python-help`} autoComplete="off" spellCheck={false} />
          <p id={`${fieldId}-python-help`}>仅用于诊断或已有专用环境。填写后会跳过 Workbench 托管 Runtime，并保存前校验可执行性。</p>
        </details>
      </div>
    </div>
    <footer className="twb-settings-footer">
      <span className={`twb-save-state ${dirty ? 'twb-dirty' : ''}`} role="status">{state.status === 'loading' ? '正在读取设置…' : state.status === 'unavailable' ? '连接设置暂不可用' : saving ? '正在保存…' : dirty ? '有未保存的修改' : !state.writable ? '当前设置不可修改' : '设置已同步'}</span>
      <div><button type="button" disabled={!editable || !dirty} title={!editable ? '当前设置不可修改或正在保存。' : !dirty ? '没有需要还原的修改。' : undefined} onClick={reset}>还原修改</button><button type="submit" className="twb-primary" disabled={!canSave} title={!editable ? (state.writable ? '正在读取或保存设置，稍后再试。' : '当前设置不可修改。') : !dirty && !confirmMode ? '没有需要保存的修改。' : !currentRoot ? '先填写项目数据目录。' : undefined}>{saving ? '保存中…' : '保存设置'}</button></div>
    </footer>
    {feedback && <p className={`twb-settings-feedback twb-${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
  </form>
}

/** 首次打开只问一次：用户确认或选择稍后配置后不再自动弹出。 */
const FIRST_RUN_KEY = 'dsh.workbench.connection-setup.v1'

export function firstRunSetupSeen(): boolean {
  try { return globalThis.localStorage?.getItem(FIRST_RUN_KEY) === '1' } catch { return false }
}

export function markFirstRunSetupSeen(): void {
  try { globalThis.localStorage?.setItem(FIRST_RUN_KEY, '1') } catch { /* 隐私模式或不提供 localStorage 时退化为本次会话内不弹 */ }
}

/** 首次打开时的工作区配置弹窗：复用项目配置页的同一份表单与保存校验。 */
export function FirstRunSetup({ form, resolvedRoot, probe, onDone, runtime, onRetryRuntime }: {
  form: ConfigForm<WorkbenchConfig>
  resolvedRoot?: string
  probe?: (command: string) => Promise<string>
  /** `saved` 为 true 表示设置已落盘，父组件可据此补建缺失的工作区清单；“稍后配置”传 false。 */
  onDone: (saved: boolean) => void
  runtime?: RuntimeStatus
  onRetryRuntime?: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const dismiss = (): void => { markFirstRunSetupSeen(); onDone(false) }
  return <div className="twb-project-backdrop">
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-first-run-dialog" role="dialog" aria-modal="true" onKeyDown={dialogKeys(element, dismiss)} aria-label="首次设置项目数据">
      <div className="twb-project-heading"><div><h2><Settings2 size={18} />首次使用：设置项目数据</h2><p>选择项目数据目录即可开始。Python Runtime 由 Workbench 自动准备，无需预先安装或填写解释器。默认值取自当前用户目录下的 <code>.dsh/dsh-workbench/project</code>。</p></div></div>
      <ConnectionSettings form={form} resolvedRoot={resolvedRoot} probe={probe} confirmMode runtime={runtime} onRetryRuntime={onRetryRuntime} onSaved={() => { markFirstRunSetupSeen(); onDone(true) }} />
      <footer className="twb-agent-dialog-actions"><span className="twb-muted">之后可在页头「项目配置」里随时修改；Python 解释器仅作为高级覆盖。</span><button type="button" onClick={dismiss}>稍后配置</button></footer>
    </div>
  </div>
}
