import React, { useEffect, useRef, useState } from 'react'
import { FolderInput, Plus, Settings2, Trash2, X } from 'lucide-react'
import type { ProjectDialog, WorkbenchState, WorkbenchStore } from './store.js'
import { Field } from './ui.js'

export function suggestProjectId(name: string, existing: readonly string[]): string {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '') || 'project'
  let id = base; let suffix = 2
  while (existing.includes(id)) id = `${base}-${suffix++}`
  return id
}

/** Actions stay available before the first project exists. */
export function Projects({ store, state }: { store: WorkbenchStore; state: WorkbenchState }) {
  const busy = state.loading.includes('project-mutation')
  const enabled = !!state.workspace?.configured && !busy && !state.loading.includes('workspace')
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [menuOpen])
  const open = (mode: ProjectDialog['mode']) => { setMenuOpen(false); store.openProjectDialog(mode) }
  return <>
    <label className="twb-project-select"><span>项目</span><select aria-label="当前项目" value={state.filters.projectId} disabled={!enabled || state.loading.includes('start')} onChange={event => { void store.selectProject(event.target.value) }}>
      {!state.workspace?.projects.length && <option value="">暂无项目</option>}
      {state.workspace?.projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}
    </select></label>
    <div className="twb-project-menu" ref={menu}>
      <button aria-label="项目管理" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!state.workspace?.configured || busy} onClick={() => setMenuOpen(value => !value)}><Settings2 size={15} />项目管理</button>
      {/* 面板常驻 DOM 并用 hidden 收敛，展开与否不影响键盘与读屏对菜单项的静态校验。 */}
      <div className="twb-project-menu-panel" role="menu" aria-label="项目管理操作" hidden={!menuOpen}>
        <button role="menuitem" onClick={() => open('create')}><Plus size={14} />新建项目</button>
        <button role="menuitem" onClick={() => open('register')}><FolderInput size={14} />接入已有项目</button>
        {state.project && <button role="menuitem" className="twb-danger" onClick={() => open('remove')}><Trash2 size={14} />移除当前项目…</button>}
      </div>
    </div>
    {state.projectDialog && <ProjectModal key={state.projectDialog.mode} store={store} state={state} dialog={state.projectDialog} busy={busy} />}
  </>
}

function ProjectModal({ store, state, dialog, busy }: { store: WorkbenchStore; state: WorkbenchState; dialog: ProjectDialog; busy: boolean }) {
  const element = useRef<HTMLDivElement>(null)
  const manuallyNamed = useRef(false)
  const title = dialog.mode === 'create' ? '新建项目' : dialog.mode === 'register' ? '接入已有项目' : '移除项目'
  const close = () => { if (!busy) store.closeProjectDialog() }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = element.current
    ;(node?.querySelector<HTMLElement>('input') || node?.querySelector<HTMLElement>('button'))?.focus()
    return () => previous?.focus()
  }, [])
  const defaultPath = `${state.workspace?.workspaceRoot.replace(/[\\/]+$/, '')}/${dialog.id.trim() || '<项目ID>'}`
  const preview = dialog.preview
  const previewing = state.loading.includes('project-preview')
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}><div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close() }
    if (event.key === 'Tab') {
      const focusable = element.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), summary, [tabindex="0"]')
      const first = focusable?.[0]; const last = focusable?.[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}>
    <div className="twb-project-heading"><div><h2>{title}</h2><p>{dialog.mode === 'create' ? '从空资产开始建设测试工程，不会复制演示用例。' : dialog.mode === 'register' ? '先预览项目与扫描配置，再确认登记到当前工作区。' : dialog.deleteFiles ? '取消登记并删除本地项目目录。' : '仅从当前工作区取消登记。'}</p></div><button aria-label="关闭项目操作" disabled={busy} onClick={close}><X size={17} /></button></div>
    <form onSubmit={event => { event.preventDefault(); if (busy) return; if (dialog.mode === 'create') void store.createProject(); else if (dialog.mode === 'remove') void store.removeProject(); else if (preview) void store.registerProject(); else void store.previewProject() }}>
      {dialog.mode === 'create' && <>
        <div className="twb-form-grid"><Field title="项目名称"><input autoFocus required aria-label="项目名称" value={dialog.name} disabled={busy} placeholder="例如：订单系统" onChange={event => store.updateProjectDialog({ name: event.target.value, ...(!manuallyNamed.current ? { id: suggestProjectId(event.target.value, state.workspace?.projects.map(project => project.id) || []) } : {}) })} /></Field><Field title="项目 ID"><input required aria-label="项目 ID" pattern="[a-zA-Z0-9](?:[a-zA-Z0-9_]|-)*" value={dialog.id} disabled={busy} placeholder="order-system" onChange={event => { manuallyNamed.current = true; store.updateProjectDialog({ id: event.target.value }) }} /></Field></div>
        <p className="twb-muted">项目 ID 是稳定身份，使用字母、数字、下划线或短横线；中文名称可保留，ID 可手动填写。</p>
        <Field title="项目目录（可选）"><input aria-label="项目目录" value={dialog.path} disabled={busy} placeholder={defaultPath} onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field>
        <p className="twb-source">留空时创建于 <code>{defaultPath}</code>，并生成 <code>code/</code>（源码与工程规则）与 <code>workspace/</code>（需求、方案、用例与资产）两个子目录。已有的非空目录不会被覆盖。</p>
      </>}
      {dialog.mode === 'register' && <>
        <Field title="已有项目目录"><input autoFocus required aria-label="已有项目目录" value={dialog.path} disabled={busy} placeholder="包含 TEST_PROJECT.yaml 的目录" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field>
        {preview && <section className="twb-card"><h3>接入预览</h3><dl><dt>项目名称</dt><dd>{preview.project.name}</dd><dt>项目 ID</dt><dd><code>{preview.project.id}</code></dd><dt>项目路径</dt><dd><code>{preview.project.path}</code></dd><dt>原扫描配置</dt><dd>{preview.source.scheduleEnabled ? `每日 ${preview.source.scheduleTime}` : '未启用每日扫描'}</dd>{preview.source.url && <><dt>远端仓库</dt><dd>{preview.source.url} · {preview.source.branch}</dd></>}</dl><p className="twb-muted">原有项目文件和扫描配置保持原样。</p>{preview.warnings.map((warning, index) => <p className="twb-notice" key={index}>{warning}</p>)}</section>}
      </>}
      {dialog.mode === 'remove' && <section className="twb-card">
        <h3>{state.project?.project.name || state.filters.projectId}</h3>
        <p><code>{state.project?.project.path}</code></p>
        {!dialog.deleteFiles && <>
          <p>确认取消登记后，全部项目文件、测试脚本、历史报告、凭据和扫描配置都会保留。</p>
          <p>该项目后续的定时扫描将停止；重新接入同一目录可继续读取原有资产。</p>
        </>}
        <label className="twb-danger-check">
          <input type="checkbox" aria-label="同时删除本地项目目录" checked={dialog.deleteFiles} disabled={busy}
            onChange={event => store.updateProjectDialog({ deleteFiles: event.target.checked })} />
          <span>同时删除本地项目目录</span>
        </label>
        {dialog.deleteFiles && <div className="twb-alert" role="alert">
          <strong>不可恢复</strong>
          <p>将从磁盘永久删除以下目录，其中包含全部用例、脚本、报告与配置：</p>
          <p><code>{state.project?.project.path}</code></p>
          <p>工作区根目录与本项目之外的内容不会被删除。请确认没有需要保留的历史证据。</p>
        </div>}
        <p className="twb-muted">正在执行、分析或保存的项目需等操作完成后再移除。</p>
      </section>}
      {dialog.error && <div className="twb-project-error twb-alert" role="alert"><span>{dialog.error}</span></div>}
      <div className="twb-project-actions"><button type="button" disabled={busy} onClick={close}>取消</button><button type="submit" className={dialog.mode === 'remove' ? 'twb-danger' : 'twb-primary'} disabled={busy || previewing || (dialog.mode === 'register' && !dialog.path.trim())}>{busy ? '正在保存…' : previewing ? '正在预览…' : dialog.mode === 'create' ? '创建空项目' : dialog.mode === 'remove' ? (dialog.deleteFiles ? '确认移除并删除文件' : '确认移除项目') : preview ? '确认接入' : '预览项目'}</button></div>
    </form>
  </div></div>
}
