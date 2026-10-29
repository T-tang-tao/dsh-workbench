import React, { useEffect, useState } from 'react'
import { FolderTree, Save, Settings2, X } from 'lucide-react'
import { Field, type ModuleProps } from '../ui.js'

export function WorkspaceConfig({ store, state, onClose }: ModuleProps & { onClose: () => void }) {
  const workspace = state.workspace
  const projects = workspace?.projects || []
  const [projectsRoot, setProjectsRoot] = useState(workspace?.projectsRoot || '')
  const [defaultProjectId, setDefaultProjectId] = useState(workspace?.defaultProjectId || '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const canSave = !!workspace?.configured && !!workspace.revision && !busy
  const submit = async () => {
    if (!canSave) return
    setBusy(true)
    setSaved(false)
    try {
      const ok = await store.updateWorkspaceConfig({ projectsRoot, defaultProjectId: defaultProjectId || undefined })
      if (ok) { setSaved(true); setTimeout(() => onClose(), 600) }
    } finally { setBusy(false) }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="项目配置">
    <div className="twb-project-heading"><div><h2><Settings2 size={18} />项目配置</h2><p>配置工作区级默认项；改动写入 DEV_WORKSPACE.yaml。</p></div><button aria-label="关闭项目配置" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="默认工作区根（只读，绝对路径）"><input disabled value={workspace?.workspaceRoot || ''} placeholder="在 DSH 设置中配置" /></Field>
      <Field title="默认项目"><select aria-label="默认项目" value={defaultProjectId} onChange={event => setDefaultProjectId(event.target.value)}><option value="">不设置默认项目</option>{projects.map(row => <option key={row.id} value={row.id}>{row.id} · {row.name}</option>)}</select></Field>
      <Field title="默认项目目录（新建项目存放位置）"><input aria-label="默认项目目录" value={projectsRoot} placeholder="留空则使用工作区根；支持相对路径或绝对路径" onChange={event => setProjectsRoot(event.target.value)} /></Field>
      <p className="twb-muted">迁移所有已登记项目到上述目录：保存后前往 DSH 设置 → 开发工作台，在「存量项目迁移」中先预览再执行。</p>
    </div>
    <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!canSave} onClick={submit}>{busy ? '正在保存…' : saved ? '已保存' : '保存配置'}</button></div>
  </div></div>
}
