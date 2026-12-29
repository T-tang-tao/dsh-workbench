import { canContinueProjectSource } from './desktop-retest.js'
import React, { useEffect, useRef, useState } from 'react'
import { Bot, FolderInput, FolderOpen, Github, Plus, Settings2, Star, Trash2, X } from 'lucide-react'
import type { ProjectDialog, WorkbenchState, WorkbenchStore } from './store.js'
import { Field } from './ui.js'
import { buildProjectInitPrompt, createProjectInitId, dispatchProjectInitSession, type AgentServices } from './agent.js'
import { errorText } from './api.js'
import type { ProjectGitTopology, ProjectInitSource } from '../shared/api.js'

export function suggestProjectId(name: string, existing: readonly string[]): string {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '') || 'project'
  let id = base; let suffix = 2
  while (existing.includes(id)) id = `${base}-${suffix++}`
  return id
}

/** 项目标识的字符集：与弹窗 `pattern` 属性同一口径，页面先校验，不把非法值留给英文原生气泡。 */
export const PROJECT_ID_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9_]|-)*$/
export const PROJECT_ID_HINT = '项目标识只能用字母或数字开头，可含字母、数字、下划线与短横线，例如 order-service。'

/** 拼接工作区根与子目录：分隔符跟随工作区根，避免建议路径里反斜杠混正斜杠。 */
export function joinWorkspacePath(root: string, segment: string): string {
  const base = root.replace(/[\\/]+$/, '')
  if (!base) return segment
  return `${base}${base.includes('\\') && !base.includes('/') ? '\\' : '/'}${segment}`
}

/** Lexical preview only; Host still validates existence, manifests and resolved boundaries. */
function directoryParent(path: string): string {
  const clean = path.trim().replace(/[\\/]+$/, '')
  const last = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  return last < 0 ? '' : clean.slice(0, last === 0 || /^[A-Za-z]:$/.test(clean.slice(0,last)) ? last + 1 : last)
}
function assetDirectoryWithinProject(path: string, projectRoot: string): boolean {
  const clean = path.trim().replace(/[\\/]+$/, '')
  if (!clean || clean.split(/[\\/]/).some(part => part === '.' || part === '..')) return false
  const absolute = /^(?:[A-Za-z]:[\\/]|[\\/])/.test(clean)
  if (!absolute) return !/[\\/:]/.test(clean)
  if (!projectRoot) return true
  const normalize = (value: string) => {
    const normalized = value.replace(/\\/g,'/').replace(/\/+$/, '')
    return /^[A-Za-z]:|^\/\//.test(normalized) ? normalized.toLowerCase() : normalized
  }
  return normalize(directoryParent(clean)) === normalize(projectRoot)
}

/** 项目标识与该目录最后一段名称不一致时返回目录名，一致或缺少任一侧时返回空串。 */
export function mismatchedDirectoryName(id: string, path: string): string {
  const trimmedId = id.trim()
  const trimmedPath = path.trim().replace(/[\\/]+$/, '')
  if (!trimmedId || !trimmedPath) return ''
  const leaf = trimmedPath.split(/[\\/]/).pop() || ''
  return leaf && leaf !== trimmedId ? leaf : ''
}

/** 标识一致性提示：目录里已有项目配置时以清单标识为准，没有配置才按目录名判定。
 *  自托管布局里目录名常常是资产目录名（如 workspace），按目录名改会与已发现配置冲突。 */
export function identityHint(id: string, path: string, discoveredId: string): { kind: 'config' | 'directory'; id: string } | undefined {
  const trimmedId = id.trim()
  if (!trimmedId || !path.trim()) return undefined
  const known = discoveredId.trim()
  if (known) return known === trimmedId ? undefined : { kind: 'config', id: known }
  const leaf = mismatchedDirectoryName(trimmedId, path)
  return leaf ? { kind: 'directory', id: leaf } : undefined
}

const SOURCE_OPTIONS: { id: ProjectInitSource; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'unified', title: '新建统一仓库项目', description: '统一管理代码、文档与测试资料。', icon: <Plus size={18} /> },
  { id: 'existing', title: '接入已有项目', description: '检查现有代码、文档与项目配置，不改动原文件。', icon: <FolderInput size={18} /> },
  { id: 'repository', title: '从代码仓库开始', description: '选择 GitHub 仓库、复用本地代码或仅登记远端。', icon: <Github size={18} /> },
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
  const openRemove = () => { setMenuOpen(false); store.openProjectDialog('remove', state.filters.projectId) }
  const openSettings = () => { setMenuOpen(false); navigate('config') }
  // 默认项目：打开工作台时优先选中的项目。没有它每次都要从列表首个手动切回自己常做的那个。
  const defaultProjectId = state.workspace?.defaultProjectId || ''
  const currentProjectId = state.filters.projectId
  const currentIsDefault = !!currentProjectId && currentProjectId === defaultProjectId
  const toggleDefault = () => { setMenuOpen(false); void store.setDefaultProject(currentIsDefault ? '' : currentProjectId) }
  return <>
    <label className="twb-project-select"><span>项目</span><select aria-label="当前项目" value={state.filters.projectId} disabled={!configured || state.loading.includes('start')} onChange={event => { void store.selectProject(event.target.value) }}>
      {!state.workspace?.projects.length && <option value="">暂无项目</option>}
      {state.workspace?.projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}{project.id === defaultProjectId ? '（默认）' : ''}</option>)}
    </select></label>
    {/* 登记项坏掉时项目清单仍可用：只给一条可点入口，详情在项目设置里逐条列。 */}
    {!!state.workspace?.warnings?.length && <button className="twb-link twb-project-warning" onClick={() => navigate('config')}>{state.workspace.warnings.length} 个项目登记无效</button>}
    {!configured && <button className="twb-project-first" onClick={() => navigate('config')}><Settings2 size={14} />去配置</button>}
    {configured && !state.workspace?.projects.length && <><button className="twb-project-first" disabled={busy} onClick={openInit}><Plus size={14} />初始化第一个项目</button><button className="twb-project-first" disabled={busy} onClick={() => { setMenuOpen(false); store.openProjectAttach() }}><FolderInput size={14} />接入已有项目</button></>}
    <div className="twb-project-menu" ref={menu}>
      <button aria-label="项目管理" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!configured || busy} onClick={() => setMenuOpen(value => !value)}><Settings2 size={15} />项目管理</button>
      {/* 收起时保留菜单结构，供键盘和读屏访问。 */}
      <div className="twb-project-menu-panel" role="menu" aria-label="项目管理操作" hidden={!menuOpen}>
        <button role="menuitem" onClick={openInit}><Plus size={14} />新建 / 接入项目</button>
        {state.projectInit && <button role="menuitem" onClick={() => { setMenuOpen(false); store.openProjectInitSession() }}><Bot size={14} />继续初始化草稿</button>}
        <button role="menuitem" onClick={openSettings}><Settings2 size={14} />项目设置</button>
        {/* 默认项目就在切换项目的地方设置：不用为了「打开时默认哪个项目」再跳进项目配置页。 */}
        {currentProjectId && <button role="menuitem" onClick={toggleDefault}><Star size={14} />{currentIsDefault ? '取消默认项目' : '设为默认项目'}</button>}
        {state.project && <button role="menuitem" className="twb-danger" onClick={openRemove}><Trash2 size={14} />移除当前项目…</button>}
      </div>
    </div>
  </>
}

/** 项目弹层挂在 Workbench 根上：工作与项目配置没有项目上下文导航，入口在那里也要能弹出来。 */
export function ProjectModal({ store, state, services, dialog, busy }: { store: WorkbenchStore; state: WorkbenchState; services: AgentServices; dialog: ProjectDialog; busy: boolean }) {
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
  // 焦点不在弹窗内时（例如刚点过页面别处）也要能按 Esc 关闭，避免整页被遮罩挡住。
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (!busy && !starting) store.closeProjectDialog()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [store, busy, starting])
  const workspaceRoot = (state.workspace?.workspaceRoot || '').replace(/[\\/]+$/, '')
  // 移除目标来自弹窗，可能与当前项目不同（项目配置里的行内移除）。
  const removing = dialog.mode === 'remove' ? state.workspace?.projects.find(project => project.id === dialog.projectId) : undefined
  const removingName = removing?.name || removing?.id || dialog.projectId || state.project?.project.name || state.filters.projectId
  const removingPath = removing?.path || removing?.projectRoot || state.project?.project.path || ''
  const suggestedId = dialog.id.trim()
  const configuredProjectsRoot = state.workspace?.projectsRoot?.trim() || ''
  const projectsRoot = !configuredProjectsRoot || configuredProjectsRoot === '.' ? workspaceRoot
    : /^(?:[A-Za-z]:[\\/]|[\\/])/.test(configuredProjectsRoot) ? configuredProjectsRoot : joinWorkspacePath(workspaceRoot, configuredProjectsRoot)
  const defaultPath = suggestedId ? joinWorkspacePath(projectsRoot, suggestedId) : ''
  const defaultAssets = defaultPath ? joinWorkspacePath(defaultPath, 'workspace') : ''
  const codeSource = dialog.codeSource || 'github'
  const assetSource = dialog.assetSource || 'skeleton'
  const localCode = codeSource === 'local'
  const remoteOnly = codeSource === 'remote-only'
  const repositoryClone = !localCode && !remoteOnly
  const reuseAssets = assetSource === 'local' || assetSource === 'preserve'
  const codePath = dialog.path.trim().replace(/[\\/]+$/, '')
  const codeParent = directoryParent(codePath)
  const repositoryProjectPath = localCode ? codeParent : defaultPath
  const repositoryTopology = dialog.gitTopology || (localCode ? 'preserve' : remoteOnly ? 'skip' : 'single')
  const repositoryBlockedReason = localCode
    ? (!codePath || !codeParent || !dialog.scan?.exists || !dialog.scan.isDirectory ? '请选择本地代码目录并通过检查。' : '')
    : (!dialog.remoteUrl.trim() ? '请先填写或选择仓库地址。' : '')
  const repositoryAssetBlockedReason = assetSource === 'clone' && !dialog.assetRemoteUrl?.trim() ? '请填写资产仓库地址。' : reuseAssets && !dialog.assetsDir.trim() ? '请选择本地资产目录。' : reuseAssets && !assetDirectoryWithinProject(dialog.assetsDir, repositoryProjectPath) ? '资产目录必须是项目根下的直属子目录。' : ''

  const scanning = state.loading.includes('project-scan')
  const existing = dialog.source === 'existing'
  const remote = dialog.source === 'remote-code-separate-docs' || dialog.source === 'repository'
  const idInvalid = !!suggestedId && !PROJECT_ID_PATTERN.test(suggestedId)
  // 项目根与项目标识必须同名（远端代码 + 独立文档的本地目录名不参与判定）：不一致时进会话只能回头追问目录归属。
  // 目录里已有项目配置时比较对象是清单标识，不再要求改成目录名。
  const hint = existing || dialog.source === 'unified' ? identityHint(suggestedId, dialog.path, dialog.scan?.projectId || '') : undefined
  const alreadyRegistered = existing && !!dialog.scan?.projectId && state.workspace?.projects.some(project => project.id === dialog.scan?.projectId)
  const canContinue = !starting && !idInvalid && !hint && !alreadyRegistered && canContinueProjectSource(dialog.source, dialog.path, scanning || picking, dialog.error, dialog.scan) && (dialog.source === 'repository' ? !repositoryBlockedReason && !repositoryAssetBlockedReason : !remote || !!dialog.remoteUrl.trim())
  const blockedReason = dialog.mode === 'init' && !canContinue && !starting
    ? dialog.error ? '请修正目录，重新检查后再继续。'
      : scanning || picking ? '等待目录检查完成。'
      : alreadyRegistered ? '该项目已登记到工作台，请在项目列表中打开。'
      : idInvalid || hint ? '请先修正项目标识。'
      : existing ? '请选择已有项目目录并通过检查。'
      : dialog.source === 'repository' ? repositoryBlockedReason || repositoryAssetBlockedReason
      : remote ? '请先填写或选择仓库地址。' : ''
    : ''
  const pickDirectory = async () => {
    setLocalError(''); setPicking(true)
    try {
      const path = await services.uiWorkspace.pickDirectory()
      if (path) { store.updateProjectDialog({ path }); await store.scanProjectSource() }
    } catch (error) { setLocalError(errorText(error)) }
    finally { setPicking(false) }
  }
  const pickAssetDirectory = async () => {
    setLocalError(''); setPicking(true)
    try {
      const path = await services.uiWorkspace.pickDirectory()
      if (path) store.updateProjectDialog({ assetsDir: path })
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
        projectPath: (dialog.source === 'repository' ? repositoryProjectPath : dialog.path.trim()) || undefined,
        localCodePath: dialog.source === 'repository' && localCode ? codePath : undefined,
        remoteUrl: remote && !(dialog.source === 'repository' && localCode) ? dialog.remoteUrl.trim() || undefined : undefined,
        branch: remote && !(dialog.source === 'repository' && localCode) ? dialog.branch.trim() || undefined : undefined,
        assetsDir: dialog.source === 'repository' ? (reuseAssets ? dialog.assetsDir.trim() : undefined) : dialog.assetsDir.trim() || (dialog.source === 'unified' && defaultAssets ? defaultAssets : undefined),
        suggestedName: dialog.name.trim() || undefined,
        suggestedId: dialog.id.trim() || undefined,
        repositoryNameWithOwner: dialog.source === 'repository' && dialog.codeSource === 'github' && dialog.repository?.nameWithOwner === dialog.remoteUrl.trim() ? dialog.repository.nameWithOwner : undefined,
        codeSource: dialog.source === 'repository' ? codeSource : undefined,
        assetSource: dialog.source === 'repository' ? assetSource : undefined,
        assetRemoteUrl: dialog.source === 'repository' && assetSource === 'clone' ? (dialog.assetRemoteUrl || '').trim() || undefined : undefined,
        assetBranch: dialog.source === 'repository' && assetSource === 'clone' ? dialog.assetBranch?.trim() || undefined : undefined,
        gitTopology: dialog.source === 'repository' ? repositoryTopology : undefined,
      }
      const receipt = await dispatchProjectInitSession(services, context, buildProjectInitPrompt(context))
      store.startProjectInitSession({ ...context, initId, sessionId: receipt.sessionId, source: dialog.source, brief: dialog.brief.trim(), path: context.projectPath || '', remoteUrl: context.remoteUrl || '', branch: context.branch || '', assetsDir: context.assetsDir || '' })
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
    <div className="twb-project-dialog-body">
    {dialog.mode === 'init' && <>
      <fieldset className="twb-init-sources"><legend>项目从哪里来？</legend>{SOURCE_OPTIONS.map(option => <label key={option.id} className={`twb-init-source-card ${dialog.source === option.id ? 'active' : ''}`}>
        <input type="radio" name="project-init-source" value={option.id} checked={dialog.source === option.id} onChange={() => store.updateProjectDialog({ source: option.id })} />
        <span className="twb-init-source-icon">{option.icon}</span><span><strong>{option.title}</strong><small>{option.description}</small></span>
      </label>)}</fieldset>
      <Field title="你希望这个项目解决什么问题？（可留空）"><textarea aria-label="项目目标描述" value={dialog.brief} disabled={starting} rows={5} placeholder="例如：接入已有订单服务代码，维护独立的需求与测试文档；代码在 Gitee，文档希望单独建 Git 仓库。我还不确定技术栈和目录怎么分。" onChange={event => store.updateProjectDialog({ brief: event.target.value })} /></Field>
      <p className="twb-muted">现在不需要选择技术栈；不确定的内容会列为待确认项。留空也能继续，Agent 会先问清目标再判断项目结构。</p>
      <div className="twb-form-grid"><Field title="项目名称（可选）"><input aria-label="项目名称" value={dialog.name} disabled={starting} placeholder="Agent 会与你确认" onChange={event => store.updateProjectDialog({ name: event.target.value, ...(!manuallyNamed.current ? { id: suggestProjectId(event.target.value, state.workspace?.projects.map(project => project.id) || []) } : {}) })} /></Field><Field title="项目标识（可选）"><input aria-label="项目标识" pattern="[a-zA-Z0-9](?:[a-zA-Z0-9_]|-)*" value={dialog.id} disabled={starting} aria-invalid={idInvalid || undefined} aria-describedby={idInvalid || hint ? 'twb-project-identity-error' : undefined} placeholder="agent-will-suggest" onChange={event => { manuallyNamed.current = true; store.updateProjectDialog({ id: event.target.value }) }} /></Field></div>
      {(idInvalid || hint) && <div className="twb-alert" id="twb-project-identity-error" role="alert">
        {idInvalid && <p>{PROJECT_ID_HINT}</p>}
        {hint?.kind === 'config' && <p>目录里已有项目配置，项目标识是「{hint.id}」，与填写的「{suggestedId}」不一致：接入按配置里的标识登记，才不会出现同一目录两个身份。{PROJECT_ID_PATTERN.test(hint.id) && <button type="button" onClick={() => store.updateProjectDialog({ id: hint.id })}>改用配置标识 {hint.id}</button>}</p>}
        {hint?.kind === 'directory' && <p>项目标识「{suggestedId}」与项目目录名「{hint.id}」不一致：两者同名，Agent 才不用再回头确认这个目录属于哪个项目。{PROJECT_ID_PATTERN.test(hint.id) && <button type="button" onClick={() => store.updateProjectDialog({ id: hint.id })}>改用目录名 {hint.id}</button>}</p>}
      </div>}
      {dialog.source === 'unified' && <><Field title="项目目录"><input aria-label="项目目录" value={dialog.path} disabled={starting} placeholder={defaultPath} onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" title="只读检查目录里是否已有项目清单或 workspace" disabled={!dialog.path.trim() || scanning || starting} onClick={() => { void store.scanProjectSource() }}>{scanning ? '正在检查…' : '检查目录'}</button></div>{dialog.scan?.manifestPath ? <div className="twb-alert" role="status"><strong>目录里已有项目配置</strong><p>发现 {dialog.scan.manifestPath}（标识 {dialog.scan.projectId || '待确认'}）。建议改用「接入已有项目」；继续新建会按复用处理，不会重建 workspace。</p><button type="button" onClick={() => store.updateProjectDialog({ source: 'existing' })}>改用接入已有项目</button></div> : dialog.scan?.hasWorkspace ? <div className="twb-alert" role="status"><strong>目录里已有 workspace</strong><p>继续新建会按复用处理，只补缺失文件，不会重建同名 workspace。</p><button type="button" onClick={() => store.updateProjectDialog({ source: 'existing' })}>改用接入已有项目</button></div> : null}<p className="twb-source">目标目录已存在且已有 code/、workspace/ 或清单时按复用处理，只补缺失；目录非空但没有项目结构时仍会中止。留空则使用建议目录 <code>{defaultPath || '（先填项目标识）'}</code>。</p></>}
      {existing && <section className="twb-init-location"><Field title="已有项目目录"><input required aria-label="已有项目目录" value={dialog.path} disabled={starting} placeholder="包含代码、文档或项目配置的目录" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" title="打开系统目录选择器，选中后只读扫描" disabled={picking || scanning || starting} onClick={() => { void pickDirectory() }}><FolderOpen size={14} />{picking ? '正在选择…' : '选择目录'}</button><button type="button" title={dialog.path.trim() ? '只读检查这个目录的代码、文档与 Git 状态' : '先选择或填写目录，再检查'} disabled={!dialog.path.trim() || scanning || starting} onClick={() => { void store.scanProjectSource() }}>{scanning ? '正在检查…' : '检查目录'}</button></div>{dialog.scan && <div className="twb-init-scan"><strong>目录检查</strong><dl><dt>存在</dt><dd>{dialog.scan.exists ? '是' : '否'}</dd><dt>项目配置</dt><dd>{dialog.scan.manifestPath ? '已发现' : '未发现'}</dd><dt>项目标识</dt><dd>{dialog.scan.projectId || '待 Agent 确认'}</dd>{dialog.scan.projectRoot && <><dt>项目根</dt><dd><code>{dialog.scan.projectRoot}</code></dd></>}<dt>代码 / 文档</dt><dd>{dialog.scan.hasCode ? `有代码（${dialog.scan.codeDir || '已解析'}）` : '无代码'} · {dialog.scan.hasWorkspace ? '有项目文档目录' : '无项目文档目录'}</dd><dt>Git</dt><dd>{dialog.scan.git.isRepository ? `${dialog.scan.git.branch || '已初始化'}${dialog.scan.git.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></dl>{!!dialog.scan.warnings?.length && <ul className="twb-init-scan-warnings">{dialog.scan.warnings.map(message => <li key={message}>{message}</li>)}</ul>}<small>目录检查不会改动任何文件。</small></div>}</section>}
      {dialog.source === 'repository' && <section className="twb-init-remote">
        <div className="twb-form-grid"><Field title="代码来源"><select aria-label="代码来源" value={codeSource} disabled={starting} onChange={event => store.updateProjectDialog({ codeSource: event.target.value as NonNullable<ProjectDialog['codeSource']> })}><option value="github">GitHub 账号选择</option><option value="paste">粘贴仓库地址</option><option value="local">本地已有代码目录</option><option value="remote-only">仅登记远端地址</option></select></Field><Field title="资产来源"><select aria-label="资产来源" value={assetSource} disabled={starting} onChange={event => store.updateProjectDialog({ assetSource: event.target.value as NonNullable<ProjectDialog['assetSource']> })}><option value="skeleton">新建 workspace 骨架</option><option value="clone">另一个仓库</option><option value="local">本地已有目录</option><option value="preserve">已有清单只登记</option></select></Field></div>
        {codeSource === 'github' && <><div className="twb-inline-actions"><button type="button" disabled={starting} onClick={() => { void store.loadGithubRepositories() }}>检查 GitHub 登录并列出仓库</button>{dialog.repositoriesError && <span role="alert">{dialog.repositoriesError}</span>}</div>
        {!!dialog.repositories?.length && <ul className="twb-init-scan-warnings">{dialog.repositories.map(item => <li key={item.nameWithOwner}><button type="button" className="twb-link" onClick={() => store.chooseRepository(item.nameWithOwner)}>{item.nameWithOwner}{item.isPrivate ? '（私有）' : ''}</button></li>)}</ul>}</>}
        {localCode ? <><Field title="本地代码目录"><input aria-label="本地代码目录" value={dialog.path} disabled={starting} onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" disabled={picking || starting} onClick={() => { void pickDirectory() }}>选择目录</button><button type="button" disabled={!codePath || scanning || starting} onClick={() => { void store.scanProjectSource() }}>{scanning ? '正在检查…' : '检查目录'}</button>{dialog.scan?.exists && dialog.scan.isDirectory && <span role="status">目录检查通过</span>}</div></> : <div className="twb-form-grid"><Field title="仓库地址"><input required aria-label="仓库地址" value={dialog.remoteUrl} disabled={starting} placeholder="https://github.com/owner/repo.git 或 owner/repo" onChange={event => store.updateProjectDialog({ remoteUrl: event.target.value })} /></Field><Field title="分支（可选）"><input aria-label="仓库分支" value={dialog.branch} disabled={starting} placeholder="默认分支" onChange={event => store.updateProjectDialog({ branch: event.target.value })} /></Field></div>}
        {dialog.assetSource === 'clone' && <div className="twb-form-grid"><Field title="资产仓库地址"><input aria-label="资产仓库地址" value={dialog.assetRemoteUrl || ''} disabled={starting} onChange={event => store.updateProjectDialog({ assetRemoteUrl: event.target.value })} /></Field><Field title="资产分支（可选）"><input aria-label="资产分支" value={dialog.assetBranch || ''} disabled={starting} placeholder="默认分支" onChange={event => store.updateProjectDialog({ assetBranch: event.target.value })} /></Field></div>}
        {reuseAssets && <><Field title="本地资产目录"><input aria-label="本地资产目录" value={dialog.assetsDir} disabled={starting} placeholder={repositoryProjectPath ? joinWorkspacePath(repositoryProjectPath, 'workspace') : 'workspace'} onChange={event => store.updateProjectDialog({ assetsDir: event.target.value })} /></Field><div className="twb-inline-actions"><button type="button" disabled={picking || starting} onClick={() => { void pickAssetDirectory() }}>选择资产目录</button><small>资产目录需位于项目根下的直属子目录。</small></div></>}
        <Field title="Git 拓扑"><select aria-label="Git 拓扑" value={repositoryTopology} disabled={starting} onChange={event => store.updateProjectDialog({ gitTopology: event.target.value as ProjectGitTopology })}><option value="single">单仓（项目根 .git）</option><option value="dual">双仓（code/ 与 workspace/ 各自仓库）</option><option value="preserve">保留现有 Git</option><option value="skip">暂不初始化</option></select></Field>
        <div className="twb-init-scan"><strong>预计（确认前）</strong><dl><dt>目标目录</dt><dd><code>{repositoryProjectPath || '（先填项目标识或选择代码目录）'}</code></dd><dt>代码</dt><dd>{localCode ? `复用 ${codePath || '本地目录'}（不克隆）` : remoteOnly ? `仅登记 ${dialog.remoteUrl || '（未填地址）'}（不克隆）` : `clone ${dialog.remoteUrl || '（未选择仓库）'}（${dialog.branch || '默认分支'}）`}</dd><dt>资产</dt><dd>{assetSource === 'clone' ? `clone ${dialog.assetRemoteUrl || '（未填地址）'}` : reuseAssets ? `${assetSource === 'preserve'?'仅登记已有清单':'复用资产'} ${dialog.assetsDir || '（先选目录）'}` : '新建 workspace 骨架'}</dd><dt>Git 拓扑</dt><dd>{repositoryTopology}{repositoryClone ? '（克隆后按真实目录判定）' : '（以只读检查的方案为准）'}</dd></dl><small>确认前不会移动或覆盖任何文件。</small></div>
        {repositoryClone && <p className="twb-muted">仓库列表来自本机 gh CLI；令牌不会进入草稿、计划或日志。克隆需要认证时请先执行 gh auth login。</p>}
      </section>}
      {dialog.source === 'remote-code-separate-docs' && <section className="twb-init-remote"><div className="twb-form-grid"><Field title="远端仓库地址"><input required aria-label="远端仓库地址" value={dialog.remoteUrl} disabled={starting} placeholder="https://example.com/team/service.git" onChange={event => store.updateProjectDialog({ remoteUrl: event.target.value })} /></Field><Field title="分支（可选）"><input aria-label="远端分支" value={dialog.branch} disabled={starting} placeholder="main" onChange={event => store.updateProjectDialog({ branch: event.target.value })} /></Field></div><Field title="项目数据目录"><input aria-label="项目数据目录" value={dialog.assetsDir} disabled={starting} placeholder={defaultAssets} onChange={event => store.updateProjectDialog({ assetsDir: event.target.value })} /></Field><Field title="本地代码目录（可选）"><input aria-label="本地代码目录" value={dialog.path} disabled={starting} placeholder="留空则由 Agent 询问是否下载代码或只登记远端仓库" onChange={event => store.updateProjectDialog({ path: event.target.value })} /></Field><p className="twb-muted">Git 访问令牌不会保存在这里，也不会交给 Agent。需要认证时请使用系统凭据入口。</p></section>}
      {dialog.source === 'unsure' && <p className="twb-source">Agent 会先确认业务目标和现有资料，再判断项目结构。</p>}
    </>}
    {dialog.mode === 'remove' && <section className="twb-card">
      <h3>{removingName}</h3>
      <p><code>{removingPath}</code></p>
      {!dialog.deleteFiles && <><p>从工作台移除后，项目文件、测试脚本、历史报告、凭据和配置都会保留。</p><p>自动检查将停止；重新接入同一目录可继续使用原有资料。</p></>}
      <label className="twb-danger-check"><input type="checkbox" aria-label="同时删除本地项目目录" checked={dialog.deleteFiles} disabled={busy} onChange={event => store.updateProjectDialog({ deleteFiles: event.target.checked })} /><span>同时删除本地项目目录</span></label>
      {dialog.deleteFiles && <div className="twb-alert" role="alert"><strong>不可恢复</strong><p>将从磁盘永久删除以下目录，其中包含全部用例、脚本、报告与配置：</p><p><code>{removingPath}</code></p><p>其他项目和项目数据不会被删除。请确认没有需要保留的历史证据。</p></div>}
      <p className="twb-muted">正在执行、分析或保存的项目需等操作完成后再移除。</p>
    </section>}
    {(dialog.error || localError) && <div className="twb-project-error twb-alert" role="alert"><span>{dialog.error || localError}</span></div>}
    </div>
    <div className="twb-project-actions">{blockedReason && <small className="twb-muted" role="status">{blockedReason}</small>}<button type="button" disabled={busy || starting} onClick={close}>取消</button>{dialog.mode === 'init' ? <button type="button" className="twb-primary" disabled={!canContinue || busy} onClick={() => { void start() }}>{starting ? '正在连接 Agent…' : '继续到初始化会话'}</button> : <button type="button" className={dialog.deleteFiles ? 'twb-danger' : 'twb-primary'} disabled={busy} onClick={() => { void store.removeProject() }}>{busy ? '正在保存…' : dialog.deleteFiles ? '确认移除并删除文件' : '确认移除项目'}</button>}</div>
  </div></div>
}
