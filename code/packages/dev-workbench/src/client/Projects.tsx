import React, { useEffect, useRef, useState } from 'react'
import { Bot, FolderInput, FolderOpen, Plus, Settings2, Trash2, X } from 'lucide-react'
import type { ProjectDialog, WorkbenchState, WorkbenchStore } from './store.js'
import { Field } from './ui.js'
import { buildProjectInitPrompt, createProjectInitId, dispatchProjectInitSession, type AgentServices } from './agent.js'
import { errorText } from './api.js'
import type { ProjectInitSource } from '../shared/api.js'

export function suggestProjectId(name: string, existing: readonly string[]): string {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '') || 'project'
  let id = base; let suffix = 2
  while (existing.includes(id)) id = `${base}-${suffix++}`
  return id
}

const SOURCE_OPTIONS: { id: ProjectInitSource; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'unified', title: '新建统一仓库项目', description: '统一管理代码、文档与测试资料。', icon: <Plus size={18} /> },
  { id: 'existing', title: '接入已有项目', description: '检查现有代码、文档与项目配置，不改动原文件。', icon: <FolderInput size={18} /> },
  { id: 'remote-code-separate-docs', title: '远端代码 + 独立文档', description: '代码与文档分开管理。', icon: <FolderOpen size={18} /> },
  { id: 'unsure', title: '我不确定，让 Agent 判断', description: '说明目标后，由 Agent 帮你确认来源。', icon: <Bot size={18} /> },
]

/** 项目管理入口。 */
export function Projects({ store, state, services, navigate }: {
  store: WorkbenchStore
  state: WorkbenchState
  services: AgentServices
  navigate: (target: 'config') => void
}) {
  const busy = state.loading.includes('project-mutation')
  const configured = !!state.workspace?.configured
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [menuOpen])
  const openInit = () => { setMenuOpen(false); store.openProjectInit() }
  const openRemove = () => { setMenuOpen(false); store.openProjectDialog('remove') }
  return <>
    <label className="twb-project-select"><span>项目</span><select aria-label="当前项目" value={state.filters.projectId} disabled={!configured || state.loading.includes('start')} onChange={event => { void store.selectProject(event.target.value) }}>
      {!state.workspace?.projects.length && <option value="">暂无项目</option>}
      {state.workspace?.projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}
    </select></label>
    {!configured && <button className="twb-project-first" onClick={() => navigate('config')}><Settings2 size={14} />去配置</button>}
    {configured && !state.workspace?.projects.length && <button className="twb-project-first" disabled={busy} onClick={openInit}><Plus size={14} />初始化第一个项目</button>}
    <div className="twb-project-menu" ref={menu}>
      <button aria-label="项目管理" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!configured || busy} onClick={() => setMenuOpen(value => !value)}><Settings2 size={15} />项目管理</button>
      {/* 收起时保留菜单结构，供键盘和读屏访问。 */}
      <div className="twb-project-menu-panel" role="menu" aria-label="项目管理操作" hidden={!menuOpen}>
        <button role="menuitem" onClick={openInit}><Plus size={14} />新建 / 接入项目</button>
        {state.projectInit && <button role="menuitem" onClick={() => { setMenuOpen(false); store.openProjectInitSession() }}><Bot size={14} />继续初始化草稿</button>}
        {state.project && <button role="menuitem" className="twb-danger" onClick={openRemove}><Trash2 size={14} />移除当前项目…</button>}
      </div>
    </div>
    {state.projectDialog && <ProjectModal key={state.projectDialog.mode} store={store} state={state} services={services} dialog={state.projectDialog} busy={busy} />}
  </>
}

function ProjectModal({ store, state, services, dialog, busy }: { store: WorkbenchStore; state: WorkbenchState; services: AgentServices; dialog: ProjectDialog; busy: boolean }) {
  const element = useRef<HTMLDivElement>(null)
  const manuallyNamed = useRef(false)
  const [starting, setStarting] = useState(false)
  const [localError, setLocalError] = useState('')
  const [picking, setPicking] = useState(false)
  const title = dialog.mode === 'init' ? '新建 / 接入项目' : '移除项目'
  const close = () => { if (!busy && !starting) store.closeProjectDialog() }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = element.current
    node?.querySelector<HTMLElement>('textarea, input, button')?.focus()
    return () => previous?.focus()
  }, [])
  const workspaceRoot = (state.workspace?.workspaceRoot || '').replace(/[\\/]+$/, '')
  const suggestedId = dialog.id.trim()
  const defaultPath = suggestedId ? `${workspaceRoot}/${suggestedId}` : ''
  const defaultAssets = defaultPath ? `${defaultPath}/workspace` : ''
  const scanning = state.loading.includes('project-scan')
  const existing = dialog.source === 'existing'
  const remote = dialog.source === 'remote-code-separate-docs'
  const canContinue = !starting && (!existing || !!dialog.path.trim()) && (!remote || !!dialog.remoteUrl.trim())
  const pickDirectory = async () => {
    setLocalError(''); setPicking(true)
    try {
      const path = await services.uiWorkspace.pickDirectory()
      if (path) { store.updateProjectDialog({ path }); await store.scanProjectSource() }
    } catch (error) { setLocalError(errorText(error)) }
    finally { setPicking(false) }
  }
  const start = async () => {
    if (!canContinue || !state.workspace?.configured) return
    setStarting(true); setLocalError('')
    try {
      const initId = createProjectInitId()
      const context = {
        workspaceRoot: state.workspace.workspaceRoot,
        initId,
        source: dialog.source,
        brief: dialog.brief.trim(),
        projectPath: dialog.path.trim() || undefined,
        remoteUrl: dialog.remoteUrl.trim() || undefined,
        branch: dialog.branch.trim() || undefined,
        assetsDir: dialog.assetsDir.trim() || (dialog.source === 'unified' && defaultAssets ? defaultAssets : undefined),
        suggestedName: dialog.name.trim() || undefined,
        suggestedId: dialog.id.trim() || undefined,
      }
      const receipt = await dispatchProjectInitSession(services, context, buildProjectInitPrompt(context))
      store.startProjectInitSession({ ...context, initId, sessionId: receipt.sessionId, source: dialog.source, brief: dialog.brief.trim(), path: dialog.path.trim(), remoteUrl: dialog.remoteUrl.trim(), branch: dialog.branch.trim(), assetsDir: context.assetsDir || '' })
    } catch (error) { setLocalError(errorText(error)) }
    finally { setStarting(false) }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}><div ref={element} className="twb-project-dialog twb-project-init-dialog" role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close() }
    if (event.key === 'Tab') {
      const focusable = element.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')
      const first = focusable?.[0]; const last = focusable?.[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}>
    <div className="twb-project-heading"><div><h2>{title}</h2><p>{dialog.mode === 'init' ? '说明目标和现有资料，Agent 会与你确认边界后生成方案。' : '默认只从工作台移除，项目文件与历史证据保留。'}</p></div><button aria-label="关闭项目操作" disabled={busy || starting} onClick={close}><X size={17} /></button></div>
    {dialog.mode === 'init' && <>
      <fieldset className="twb-init-sources"><legend>项目从哪里来？</legend>{SOURCE_OPTIONS.map(option => <label key={option.id} className={`twb-init-source-card ${dialog.source === option.id ? 'active' : ''}`}>
        <input type="radio" name="project-init-source" value={option.id} checked={dialog.source === option.id} onChange={() => store.updateProjectDialog({ source: option.id })} />
        <span className="twb-init-source-icon">{option.icon}</span><span><strong>{option.title}</strong><small>{option.description}</small></span>
      </label>)}</fieldset>
      <Field title="你希望这个项目解决什么问题？"><textarea required aria-label="项目目标描述" value={dialog.brief} disabled={starting} rows={5} placeholder="例如：接入已有订单服务代码，维护独立的需求与测试文档；代码在 Gitee，文档希望单独建 Git 仓库。我还不确定技术栈和目录怎么分。" onChange={event => store.updateProjectDialog({ brief: event.target.value })} /></Field>
      <p className="twb-muted">现在不需要选择技术栈；不确定的内容会列为待确认项。</p>
      <div className="twb-form-grid"><Field title="项目名称（可选）"><input aria-label="项目名称" value={dialog.name} disabled={starting} placeholder="Agent 会与你确认" onChange={event => store.updateProjectDialog({ name: event.target.value, ...(!manuallyNamed.current ? { id: suggestProjectId(event.target.value, state.workspace?.projects.map(project => project.id) || []) } : {}) })} /></Field><Field title="项目标识（可选）"><input aria-label="项目标识" pattern="[a-zA-Z0-9](?:[a-zA-Z0-9_]|-)*" value={dialog.id} disabled={starting} placeholder="agent-will-suggest" onChange={event => { manuallyNamed.current = true; store.updateProjectDialog({ id: event.target.value }) }} /></Field></div>
      {dialog.source === 'unified' && <><Field title="项目目录"><input aria-label="项目目录" value={dialog.path} disabled={starting} placeholder={defaultPath} onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><p className="twb-source">目标目录非空时中止；确认后按方案创建项目文件。</p></>}
      {existing && <section className="twb-init-location"><Field title="已有项目目录"><input required aria-label="已有项目目录" value={dialog.path} disabled={starting} placeholder="包含代码、文档或项目配置的目录" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" disabled={!dialog.path.trim() || scanning || picking} onClick={() => { void pickDirectory() }}><FolderOpen size={14} />{picking ? '正在选择…' : '选择目录'}</button><button type="button" disabled={!dialog.path.trim() || scanning || starting} onClick={() => { void store.scanProjectSource() }}>{scanning ? '正在检查…' : '检查目录'}</button></div>{dialog.scan && <div className="twb-init-scan"><strong>目录检查</strong><dl><dt>存在</dt><dd>{dialog.scan.exists ? '是' : '否'}</dd><dt>项目配置</dt><dd>{dialog.scan.manifestPath ? '已发现' : '未发现'}</dd><dt>项目标识</dt><dd>{dialog.scan.projectId || '待 Agent 确认'}</dd><dt>代码 / 文档</dt><dd>{dialog.scan.hasCode ? '有代码' : '无代码'} · {dialog.scan.hasWorkspace ? '有项目文档目录' : '无项目文档目录'}</dd><dt>Git</dt><dd>{dialog.scan.git.isRepository ? `${dialog.scan.git.branch || '已初始化'}${dialog.scan.git.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></dl><small>目录检查不会改动任何文件。</small></div>}</section>}
      {remote && <section className="twb-init-remote"><div className="twb-form-grid"><Field title="远端仓库地址"><input required aria-label="远端仓库地址" value={dialog.remoteUrl} disabled={starting} placeholder="https://example.com/team/service.git" onChange={event => store.updateProjectDialog({ remoteUrl: event.target.value })} /></Field><Field title="分支（可选）"><input aria-label="远端分支" value={dialog.branch} disabled={starting} placeholder="main" onChange={event => store.updateProjectDialog({ branch: event.target.value })} /></Field></div><Field title="项目数据目录"><input aria-label="项目数据目录" value={dialog.assetsDir} disabled={starting} placeholder={defaultAssets} onChange={event => store.updateProjectDialog({ assetsDir: event.target.value })} /></Field><Field title="本地代码目录（可选）"><input aria-label="本地代码目录" value={dialog.path} disabled={starting} placeholder="留空则由 Agent 询问是否下载代码或只登记远端仓库" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><p className="twb-muted">Git 访问令牌不会保存在这里，也不会交给 Agent。需要认证时请使用系统凭据入口。</p></section>}
      {dialog.source === 'unsure' && <p className="twb-source">Agent 会先确认业务目标和现有资料，再判断项目结构。</p>}
    </>}
    {dialog.mode === 'remove' && <section className="twb-card">
      <h3>{state.project?.project.name || state.filters.projectId}</h3>
      <p><code>{state.project?.project.path}</code></p>
      {!dialog.deleteFiles && <><p>从工作台移除后，项目文件、测试脚本、历史报告、凭据和配置都会保留。</p><p>自动检查将停止；重新接入同一目录可继续使用原有资料。</p></>}
      <label className="twb-danger-check"><input type="checkbox" aria-label="同时删除本地项目目录" checked={dialog.deleteFiles} disabled={busy} onChange={event => store.updateProjectDialog({ deleteFiles: event.target.checked })} /><span>同时删除本地项目目录</span></label>
      {dialog.deleteFiles && <div className="twb-alert" role="alert"><strong>不可恢复</strong><p>将从磁盘永久删除以下目录，其中包含全部用例、脚本、报告与配置：</p><p><code>{state.project?.project.path}</code></p><p>其他项目和项目数据不会被删除。请确认没有需要保留的历史证据。</p></div>}
      <p className="twb-muted">正在执行、分析或保存的项目需等操作完成后再移除。</p>
    </section>}
    {(dialog.error || localError) && <div className="twb-project-error twb-alert" role="alert"><span>{dialog.error || localError}</span></div>}
    <div className="twb-project-actions"><button type="button" disabled={busy || starting} onClick={close}>取消</button>{dialog.mode === 'init' ? <button type="button" className="twb-primary" disabled={!canContinue || busy} onClick={() => { void start() }}>{starting ? '正在连接 Agent…' : '继续'}</button> : <button type="button" className={dialog.deleteFiles ? 'twb-danger' : 'twb-primary'} disabled={busy} onClick={() => { void store.removeProject() }}>{busy ? '正在保存…' : dialog.deleteFiles ? '确认移除并删除文件' : '确认移除项目'}</button>}</div>
  </div></div>
}
