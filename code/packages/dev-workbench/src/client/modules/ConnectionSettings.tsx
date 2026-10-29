import React, { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { errorText } from '../api.js'

/**
 * 宿主级插件配置：资产工作区根与 Python 解释器。
 * 默认项目与默认项目目录由 DEV_WORKSPACE.yaml 维护，不在这里重复出现，避免两个可编辑入口互相覆盖。
 */
export interface WorkbenchConfig { workspaceRoot: string; pythonExecutable: string }

/**
 * 连接设置表单：写宿主的插件配置表单（ConfigForm）。
 * 工作区根支持相对路径（相对宿主进程 cwd 解析）与绝对路径，这里回显解析后的绝对路径。
 */
export function ConnectionSettings({ form, resolvedRoot, onSaved }: {
  form: ConfigForm<WorkbenchConfig>
  /** 宿主解析后的工作区绝对路径，来自工作区快照。 */
  resolvedRoot?: string
  /** 保存成功后回调，便于上层按新的工作区根重读资产。 */
  onSaved?: (workspaceRoot: string) => void
}) {
  // 服务端渲染同样需要快照来源，否则 React 会退回客户端渲染并中断整页输出。
  const state = useSyncExternalStore(listener => form.subscribe(listener), () => form.getSnapshot(), () => form.getSnapshot())
  const fieldId = useId()
  const [workspaceRoot, setRoot] = useState('')
  const [pythonExecutable, setPython] = useState('python')
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'warning'; message: string }>()
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (state.value) { setRoot(state.value.workspaceRoot); setPython(state.value.pythonExecutable) }
  }, [state.value])
  const dirty = !!state.value && (workspaceRoot.trim() !== state.value.workspaceRoot || pythonExecutable.trim() !== state.value.pythonExecutable)
  const editable = state.status === 'ready' && state.writable && !saving
  const canSave = editable && dirty && !!workspaceRoot.trim() && !!pythonExecutable.trim()
  function reset(): void {
    if (!state.value) return
    setRoot(state.value.workspaceRoot); setPython(state.value.pythonExecutable); setFeedback(undefined)
  }
  async function save(): Promise<void> {
    if (!canSave) return
    setSaving(true); setFeedback(undefined)
    try {
      const accepted = await form.mutate([{ op: 'set', path: ['workspaceRoot'], value: workspaceRoot.trim() }, { op: 'set', path: ['pythonExecutable'], value: pythonExecutable.trim() }], state.revision)
      if (accepted) { setFeedback({ kind: 'success', message: '连接设置已保存。' }); onSaved?.(workspaceRoot.trim()) }
      else setFeedback({ kind: 'warning', message: '保存未被接受，已同步宿主的最新设置。请核对字段后重新保存。' })
    } catch (error) { setFeedback({ kind: 'error', message: errorText(error) }) }
    finally { setSaving(false) }
  }
  return <form className="twb-settings-form" onSubmit={event => { event.preventDefault(); void save() }}>
    <div className="twb-settings-fields">
      <div className="twb-settings-field">
        <label htmlFor={`${fieldId}-workspace`}>资产工作区</label>
        <input id={`${fieldId}-workspace`} value={workspaceRoot} disabled={!editable} onChange={event => { setRoot(event.target.value); setFeedback(undefined) }} placeholder="包含 DEV_WORKSPACE.yaml 的目录" aria-describedby={`${fieldId}-workspace-help`} autoComplete="off" spellCheck={false} required />
        <p id={`${fieldId}-workspace-help`}>支持相对路径（相对 DSH 进程工作目录）与绝对路径，默认 <code>project</code> 随仓库位置自适应。当前解析为：<code>{resolvedRoot || '未解析'}</code>。项目、测试用例与历史报告从这里读取。</p>
      </div>
      <div className="twb-settings-field">
        <label htmlFor={`${fieldId}-python`}>Python 解释器</label>
        <input id={`${fieldId}-python`} value={pythonExecutable} disabled={!editable} onChange={event => { setPython(event.target.value); setFeedback(undefined) }} placeholder="python 或解释器完整路径" aria-describedby={`${fieldId}-python-help`} autoComplete="off" spellCheck={false} required />
        <p id={`${fieldId}-python-help`}>推荐使用测试项目虚拟环境中的解释器；也可填写宿主可执行的 <code>python</code> 命令。</p>
      </div>
    </div>
    <div className="twb-settings-note"><span aria-hidden="true">i</span><p>运行入口随插件安装。项目环境仍从各项目的 <code>test_data/env-*.yaml</code> 读取；每次运行会保留配置快照。</p></div>
    <footer className="twb-settings-footer">
      <span className={`twb-save-state ${dirty ? 'twb-dirty' : ''}`} role="status">{state.status === 'loading' ? '正在读取设置…' : state.status === 'unavailable' ? '连接设置暂不可用' : saving ? '正在保存…' : dirty ? '有未保存的修改' : !state.writable ? '当前设置为只读' : '已与宿主配置同步'}</span>
      <div><button type="button" disabled={!editable || !dirty} onClick={reset}>还原修改</button><button type="submit" className="twb-primary" disabled={!canSave}>{saving ? '保存中…' : '保存连接设置'}</button></div>
    </footer>
    {feedback && <p className={`twb-settings-feedback twb-${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
  </form>
}