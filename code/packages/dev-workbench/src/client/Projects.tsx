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
  { id: 'unified', title: '新建统一仓库项目', description: '在一个项目根内创建 code/ 与 workspace/，适合从零开始。', icon: <Plus size={18} /> },
  { id: 'existing', title: '接入已有项目', description: '只读扫描现有代码、文档与清单，不移动、不覆盖原文件。', icon: <FolderInput size={18} /> },
  { id: 'remote-code-separate-docs', title: '远端代码 + 独立文档', description: '代码仓与文档仓分开管理，可 clone、引用本地代码或仅登记远端。', icon: <FolderOpen size={18} /> },
  { id: 'unsure', title: '我不确定，让 Agent 判断', description: '先描述你的目标，Agent 再通过动态问题卡帮助你判断。', icon: <Bot size={18} /> },
]

/** Actions stay available before the first project exists. */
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
      {/* 面板常驻 DOM 并用 hidden 收敛，展开与否不影响键盘与读屏对菜单项的静态校验。 */}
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
    <div className="twb-project-heading"><div><h2>{title}</h2><p>{dialog.mode === 'init' ? '先说明你要做什么。Agent 会只读检查环境，通过问题卡与你确认边界、来源与技术约束，再生成可编辑方案。' : '默认只取消登记，全部项目文件与历史证据保留。'}</p></div><button aria-label="关闭项目操作" disabled={busy || starting} onClick={close}><X size={17} /></button></div>
    {dialog.mode === 'init' && <>
      <fieldset className="twb-init-sources"><legend>项目从哪里来？</legend>{SOURCE_OPTIONS.map(option => <label key={option.id} className={`twb-init-source-card ${dialog.source === option.id ? 'active' : ''}`}>
        <input type="radio" name="project-init-source" value={option.id} checked={dialog.source === option.id} onChange={() => store.updateProjectDialog({ source: option.id })} />
        <span className="twb-init-source-icon">{option.icon}</span><span><strong>{option.title}</strong><small>{option.description}</small></span>
      </label>)}</fieldset>
      <Field title="你希望这个项目解决什么问题？"><textarea required aria-label="项目目标描述" value={dialog.brief} disabled={starting} rows={5} placeholder="例如：接入已有订单服务代码，维护独立的需求与测试文档；代码在 Gitee，文档希望单独建 Git 仓库。我还不确定技术栈和目录怎么分。" onChange={event => store.updateProjectDialog({ brief: event.target.value })} /></Field>
      <p className="twb-muted">这段原始描述会原样交给 Agent。现在不需要选择技术栈；不确定的内容会被记录为待确认项，而不是由界面替你决定。</p>
      <div className="twb-form-grid"><Field title="项目名称（可选）"><input aria-label="项目名称" value={dialog.name} disabled={starting} placeholder="Agent 会与你确认" onChange={event => store.updateProjectDialog({ name: event.target.value, ...(!manuallyNamed.current ? { id: suggestProjectId(event.target.value, state.workspace?.projects.map(project => project.id) || []) } : {}) })} /></Field><Field title="项目 ID（可选）"><input aria-label="项目 ID" pattern="[a-zA-Z0-9](?:[a-zA-Z0-9_]|-)*" value={dialog.id} disabled={starting} placeholder="agent-will-suggest" onChange={event => { manuallyNamed.current = true; store.updateProjectDialog({ id: event.target.value }) }} /></Field></div>
      {dialog.source === 'unified' && <><Field title="项目根"><input aria-label="项目根" value={dialog.path} disabled={starting} placeholder={defaultPath} onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><p className="twb-source">确认后只会创建方案明确列出的 <code>code/</code>、<code>workspace/</code>、<code>README.md</code>、<code>AGENTS.md</code> 与清单文件；目标非空时中止。</p></>}
      {existing && <section className="twb-init-location"><Field title="已有项目目录"><input required aria-label="已有项目目录" value={dialog.path} disabled={starting} placeholder="包含代码、文档或 TEST_PROJECT.yaml 的目录" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" disabled={!dialog.path.trim() || scanning || picking} onClick={() => { void pickDirectory() }}><FolderOpen size={14} />{picking ? '正在选择…' : '选择目录'}</button><button type="button" disabled={!dialog.path.trim() || scanning || starting} onClick={() => { void store.scanProjectSource() }}>{scanning ? '正在只读扫描…' : '只读扫描'}</button></div>{dialog.scan && <div className="twb-init-scan"><strong>扫描摘要</strong><dl><dt>存在</dt><dd>{dialog.scan.exists ? '是' : '否'}</dd><dt>已有清单</dt><dd>{dialog.scan.manifestPath || '未发现'}</dd><dt>项目 ID</dt><dd>{dialog.scan.projectId || '待 Agent 确认'}</dd><dt>代码 / 文档</dt><dd>{dialog.scan.hasCode ? '有代码' : '无代码'} · {dialog.scan.hasWorkspace ? '有文档工作区' : '无文档工作区'}</dd><dt>Git</dt><dd>{dialog.scan.git.isRepository ? `${dialog.scan.git.branch || '已初始化'}${dialog.scan.git.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></dl><small>扫描只读，不会创建、移动或覆盖任何文件。</small></div>}</section>}
      {remote && <section className="twb-init-remote"><div className="twb-form-grid"><Field title="远端仓库 URL"><input required aria-label="远端仓库 URL" value={dialog.remoteUrl} disabled={starting} placeholder="https://example.com/team/service.git" onChange={event => store.updateProjectDialog({ remoteUrl: event.target.value })} /></Field><Field title="分支（可选）"><input aria-label="远端分支" value={dialog.branch} disabled={starting} placeholder="main" onChange={event => store.updateProjectDialog({ branch: event.target.value })} /></Field></div><Field title="文档目录"><input aria-label="文档目录" value={dialog.assetsDir} disabled={starting} placeholder={defaultAssets} onChange={event => store.updateProjectDialog({ assetsDir: event.target.value })} /></Field><Field title="本地已有代码路径（可选）"><input aria-label="本地已有代码路径" value={dialog.path} disabled={starting} placeholder="留空则由 Agent 询问是否 clone 或只登记远端" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><p className="twb-muted">Git token 不在这里填写，也不会进入会话、方案或日志。确需认证时使用工程师界面的系统凭据入口。</p></section>}
      {dialog.source === 'unsure' && <p className="twb-source">Agent 会先问业务目标与已有资产，再判断是统一仓库、接入已有项目，还是拆分代码与文档。</p>}
    </>}
    {dialog.mode === 'remove' && <section className="twb-card">
      <h3>{state.project?.project.name || state.filters.projectId}</h3>
      <p><code>{state.project?.project.path}</code></p>
      {!dialog.deleteFiles && <><p>确认取消登记后，全部项目文件、测试脚本、历史报告、凭据和扫描配置都会保留。</p><p>该项目后续的定时扫描将停止；重新接入同一目录可继续读取原有资产。</p></>}
      <label className="twb-danger-check"><input type="checkbox" aria-label="同时删除本地项目目录" checked={dialog.deleteFiles} disabled={busy} onChange={event => store.updateProjectDialog({ deleteFiles: event.target.checked })} /><span>同时删除本地项目目录</span></label>
      {dialog.deleteFiles && <div className="twb-alert" role="alert"><strong>不可恢复</strong><p>将从磁盘永久删除以下目录，其中包含全部用例、脚本、报告与配置：</p><p><code>{state.project?.project.path}</code></p><p>工作区根目录与本项目之外的内容不会被删除。请确认没有需要保留的历史证据。</p></div>}
      <p className="twb-muted">正在执行、分析或保存的项目需等操作完成后再移除。</p>
    </section>}
    {(dialog.error || localError) && <div className="twb-project-error twb-alert" role="alert"><span>{dialog.error || localError}</span></div>}
    <div className="twb-project-actions"><button type="button" disabled={busy || starting} onClick={close}>取消</button>{dialog.mode === 'init' ? <button type="button" className="twb-primary" disabled={!canContinue || busy} onClick={() => { void start() }}>{starting ? '正在打开 Agent 会话…' : '继续到 Agent'}</button> : <button type="button" className={dialog.deleteFiles ? 'twb-danger' : 'twb-primary'} disabled={busy} onClick={() => { void store.removeProject() }}>{busy ? '正在保存…' : dialog.deleteFiles ? '确认移除并删除文件' : '确认移除项目'}</button>}</div>
  </div></div>
}