import React, { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { errorText, type WorkbenchRemote } from './api.js'
import type { ProjectMigrateResult } from '../shared/api.js'

export interface WorkbenchConfig { workspaceRoot: string; pythonExecutable: string; projectsRoot: string }
export function Settings({ form, api }: { form: ConfigForm<WorkbenchConfig>; api?: WorkbenchRemote }) {
  const state = useSyncExternalStore(listener => form.subscribe(listener), () => form.getSnapshot())
  const fieldId = useId()
  const [workspaceRoot, setRoot] = useState('')
  const [pythonExecutable, setPython] = useState('python')
  const [projectsRoot, setProjectsRoot] = useState('')
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'warning'; message: string }>()
  const [resolvedRoot, setResolvedRoot] = useState('')
  const [saving, setSaving] = useState(false)
  const [migration, setMigration] = useState<ProjectMigrateResult>()
  const [migrating, setMigrating] = useState(false)
  useEffect(() => {
    if (state.value) { setRoot(state.value.workspaceRoot); setPython(state.value.pythonExecutable); setProjectsRoot(state.value.projectsRoot ?? '') }
  }, [state.value])
  // 相对工作区根按宿主进程 cwd 解析；设置页回显解析后的绝对路径。
  useEffect(() => {
    if (!api) return
    let cancelled = false
    void api.workspace().then(result => { if (!cancelled && result.ok) setResolvedRoot(result.value.workspaceRoot) }).catch(() => { if (!cancelled) setResolvedRoot('') })
    return () => { cancelled = true }
  }, [api, state.value?.workspaceRoot])

  const dirty = !!state.value && (workspaceRoot.trim() !== state.value.workspaceRoot || pythonExecutable.trim() !== state.value.pythonExecutable || projectsRoot.trim() !== (state.value.projectsRoot ?? ''))
  const editable = state.status === 'ready' && state.writable && !saving
  const canSave = editable && dirty && !!workspaceRoot.trim() && !!pythonExecutable.trim()

  async function planMigration() {
    if (migrating || !api) return
    setMigrating(true); setFeedback(undefined); setMigration(undefined)
    try {
      const result = await api.migrateProjects({ workspaceRoot: state.value!.workspaceRoot, expectedRevision: String(state.revision ?? ''), projectsRoot: projectsRoot.trim(), dryRun: true })
      if (!result.ok) throw new Error(result.error.message)
      setMigration(result.value)
      setFeedback(result.value.conflicts.length
        ? { kind: 'warning', message: `有 ${result.value.conflicts.length} 个项目无法迁移，请先处理冲突。` }
        : { kind: 'success', message: `可迁移 ${result.value.plan.filter(row => row.status === 'move').length} 个项目。确认后才会真正移动文件。` })
    } catch (error) { setFeedback({ kind: 'error', message: errorText(error) }) }
    finally { setMigrating(false) }
  }
  async function runMigration() {
    if (migrating || !migration || !api) return
    setMigrating(true); setFeedback(undefined)
    try {
      const result = await api.migrateProjects({ workspaceRoot: state.value!.workspaceRoot, expectedRevision: String(state.revision ?? ''), projectsRoot: projectsRoot.trim(), dryRun: false })
      if (!result.ok) throw new Error(result.error.message)
      setMigration(result.value)
      setFeedback(result.value.ok
        ? { kind: 'success', message: `已迁移 ${result.value.moved.length} 个项目。请点击“刷新资产”重新加载。` }
        : { kind: 'error', message: result.value.errors.join('；') || '迁移未完成。' })
    } catch (error) { setFeedback({ kind: 'error', message: errorText(error) }) }
    finally { setMigrating(false) }
  }
  function reset() {
    if (!state.value) return
    setRoot(state.value.workspaceRoot); setPython(state.value.pythonExecutable); setProjectsRoot(state.value.projectsRoot ?? ''); setFeedback(undefined)
  }
  async function save() {
    if (!canSave) return
    setSaving(true); setFeedback(undefined)
    try {
      const accepted = await form.mutate([{ op: 'set', path: ['workspaceRoot'], value: workspaceRoot.trim() }, { op: 'set', path: ['pythonExecutable'], value: pythonExecutable.trim() }, { op: 'set', path: ['projectsRoot'], value: projectsRoot.trim() }], state.revision)
      setFeedback(accepted
        ? { kind: 'success', message: '设置已保存。点击“刷新资产”以加载项目。' }
        : { kind: 'warning', message: '保存未被接受，已同步宿主的最新设置。请核对字段后重新保存。' })
    } catch (error) { setFeedback({ kind: 'error', message: errorText(error) }) }
    finally { setSaving(false) }
  }

  return <section className="twb-settings twb" aria-labelledby={`${fieldId}-title`}>
    <header className="twb-settings-heading">
      <div className="twb-eyebrow">DEV WORKBENCH</div>
      <h2 id={`${fieldId}-title`}>开发工作台设置</h2>
      <p>配置测试资产的位置与执行环境，让页面、Agent 和终端使用同一套测试入口。</p>
    </header>
    {state.status === 'unavailable' && <div role="alert" className="twb-alert">宿主尚未提供开发工作台设置。</div>}
    {state.status === 'ready' && !state.writable && <div role="status" className="twb-notice">当前配置为只读，可查看已保存的连接信息。</div>}
    <form className="twb-settings-form" aria-busy={saving || state.status === 'loading'} onSubmit={event => { event.preventDefault(); void save() }}>
      <div className="twb-settings-fields">
        <div className="twb-settings-field">
          <label htmlFor={`${fieldId}-workspace`}>资产工作区</label>
          <input id={`${fieldId}-workspace`} value={workspaceRoot} disabled={!editable} onChange={event => { setRoot(event.target.value); setFeedback(undefined) }} placeholder="包含 DEV_WORKSPACE.yaml 的目录" aria-describedby={`${fieldId}-workspace-help`} autoComplete="off" spellCheck={false} required />
          <p id={`${fieldId}-workspace-help`}>支持相对路径（相对 DSH 进程工作目录）与绝对路径，默认 <code>project</code> 随仓库位置自适应。当前解析为：<code>{resolvedRoot || '未解析'}</code>。项目、测试用例与历史报告从这里读取。</p>
        </div>
        <div className="twb-settings-field">
          <label htmlFor={`${fieldId}-projects`}>默认项目目录</label>
          <input id={`${fieldId}-projects`} value={projectsRoot} disabled={!editable} onChange={event => { setProjectsRoot(event.target.value); setFeedback(undefined) }} placeholder="留空则使用工作区根" aria-describedby={`${fieldId}-projects-help`} autoComplete="off" spellCheck={false} />
          <p id={`${fieldId}-projects-help`}>新建项目默认创建在此目录下（每个项目一个子目录）。可填相对工作区的路径或绝对路径；留空时沿用工作区根（<code>&lt;工作区根&gt;</code>）。</p>
        </div>
        <div className="twb-settings-field">
          <label htmlFor={`${fieldId}-python`}>Python 解释器</label>
          <input id={`${fieldId}-python`} value={pythonExecutable} disabled={!editable} onChange={event => { setPython(event.target.value); setFeedback(undefined) }} placeholder="python 或解释器完整路径" aria-describedby={`${fieldId}-python-help`} autoComplete="off" spellCheck={false} required />
          <p id={`${fieldId}-python-help`}>推荐使用测试项目虚拟环境中的解释器；也可填写宿主可执行的 <code>python</code> 命令。</p>
        </div>
      </div>
      {state.value && api && (
        <div className="twb-settings-migration">
          <div className="twb-settings-migration-head">
            <div>
              <h3>存量项目迁移</h3>
              <p>把现有不在默认项目目录下的项目移动到该目录。先预览再执行；执行后逐个项目校验完整性，任一失败会回滚。</p>
            </div>
            <div className="twb-settings-migration-actions">
              <button type="button" disabled={!editable || migrating || !projectsRoot.trim()} onClick={() => { void planMigration() }}>预览迁移计划</button>
              <button type="button" className="twb-primary" disabled={!editable || migrating || !migration || migration.dryRun === false || migration.conflicts.length > 0 || migration.plan.every(row => row.status !== 'move')} onClick={() => { void runMigration() }}>
                {migrating ? '正在处理…' : '执行迁移'}
              </button>
            </div>
          </div>
          {migration && <table className="twb-settings-migration-table">
            <thead><tr><th>项目</th><th>状态</th><th>原路径</th><th>目标路径</th></tr></thead>
            <tbody>
              {migration.plan.map(row => <tr key={row.projectId} className={row.status === 'conflict' ? 'twb-migration-conflict' : ''}>
                <td><code>{row.projectId}</code></td>
                <td>{row.status === 'move' ? '待迁移' : row.status === 'in-place' ? '已在目标位置' : '冲突'}</td>
                <td><code className="twb-path">{row.from}</code></td>
                <td><code className="twb-path">{row.to}</code>{row.reason && <span className="twb-muted"> {row.reason}</span>}</td>
              </tr>)}
            </tbody>
          </table>}
        </div>
      )}
      <div className="twb-settings-note"><span aria-hidden="true">i</span><p>运行入口随插件安装。项目环境仍从各项目的 <code>test_data/env-*.yaml</code> 读取；每次运行会保留配置快照。</p></div>
      <footer className="twb-settings-footer">
        <span className={`twb-save-state ${dirty ? 'twb-dirty' : ''}`} role="status">{state.status === 'loading' ? '正在读取设置…' : state.status === 'unavailable' ? '设置暂不可用' : saving ? '正在保存…' : dirty ? '有未保存的修改' : !state.writable ? '当前设置为只读' : '已与宿主配置同步'}</span>
        <div><button type="button" disabled={!editable || !dirty} onClick={reset}>还原修改</button><button type="submit" className="twb-primary" disabled={!canSave}>{saving ? '保存中…' : '保存设置'}</button></div>
      </footer>
      {feedback && <p className={`twb-settings-feedback twb-${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
    </form>
  </section>
}