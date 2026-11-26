import React, { useEffect, useState } from 'react'
import { FolderTree, GitBranch, Plus, RefreshCw, Save, Settings2, Trash2, Wrench } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ProjectGitTopology, ProjectInitGitState } from '../../shared/api.js'
import { Field, Hint, type ModuleProps } from '../ui.js'
import { ConnectionSettings, type WorkbenchConfig } from './ConnectionSettings.js'

const GIT_TOPOLOGY_LABELS: Record<ProjectGitTopology, string> = {
  single: '项目根单仓库（code/ 与 workspace/ 同仓）',
  dual: '代码与文档各自独立仓库',
  preserve: '保持既有仓库',
  skip: '未使用 Git',
}

type GitTarget = 'root' | 'code' | 'workspace'

const GIT_TARGET_LABELS: Record<GitTarget, string> = { root: '项目根', code: '代码目录 code/', workspace: '文档目录 workspace/' }

/** 项目配置：连接设置、工作区默认项、目录迁移与环境概况。 */
export function ProjectConfig({ store, state, navigate, form }: ModuleProps & { form: ConfigForm<WorkbenchConfig> }) {
  const workspace = state.workspace
  const projects = workspace?.projects || []
  const [projectsRoot, setProjectsRoot] = useState(workspace?.projectsRoot || '')
  const [defaultProjectId, setDefaultProjectId] = useState(workspace?.defaultProjectId || '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => { setProjectsRoot(workspace?.projectsRoot || ''); setDefaultProjectId(workspace?.defaultProjectId || '') }, [workspace?.projectsRoot, workspace?.defaultProjectId])
  useEffect(() => { void store.loadEnvironments() }, [store, state.filters.projectId])
  useEffect(() => { void store.loadProjectGit() }, [store, state.filters.projectId])
  const [gitBusy, setGitBusy] = useState('')
  const [remoteEdit, setRemoteEdit] = useState<{ target: GitTarget; value: string } | null>(null)
  const gitView = state.projectGit
  // 单仓拓扑只显示一行；其余按目录逐行展示（不合并隐藏）。
  const gitRows: { target: GitTarget; label: string; view: ProjectInitGitState }[] = gitView
    ? gitView.topology === 'single'
      ? [{ target: 'root', label: '项目根（含 code/ 与 workspace/）', view: gitView.root }]
      : (['root', 'code', 'workspace'] as const).map(target => ({ target, label: GIT_TARGET_LABELS[target], view: gitView[target] }))
    : []
  const runGitAction = async (key: string, action: () => Promise<boolean>): Promise<void> => {
    setGitBusy(key)
    try { if (await action()) setRemoteEdit(null) } finally { setGitBusy('') }
  }
  const projectView = state.project
  const canSave = !!workspace?.configured && !!workspace.revision && !busy
  const dirty = !!workspace && (projectsRoot !== (workspace.projectsRoot || '') || defaultProjectId !== (workspace.defaultProjectId || ''))
  const submit = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true); setSaved(false)
    // 空串表示清除对应的默认项。
    try { const ok = await store.updateWorkspaceConfig({ projectsRoot, defaultProjectId }); if (ok) setSaved(true) }
    finally { setBusy(false) }
  }
  // 迁移只使用已保存的默认项目目录。
  const migrationTarget = (workspace?.projectsRoot || '').trim()
  const migration = state.migration
  const migrating = state.loading.includes('migration')
  const environments = state.environments?.environments || []
  const projectName = (projectId: string): string => projects.find(row => row.id === projectId)?.name || projectId
  // 项目约定（README.md / AGENTS.md / 产品文档模板）只在后端投影了结果且判定不齐备时提示。
  const conventions = projectView?.conventions
  const missingConventions = conventions && !conventions.ok ? conventions : undefined
  // 登记失败的项目不会出现在 projects 里，但原因必须能在设置页逐条读到。
  const registrationWarnings = workspace?.warnings || []
  return <div className="twb-module">
    {missingConventions && <section className="twb-card twb-conventions-hint" aria-label="项目约定未初始化">
      <div className="twb-section-head"><div><h2><Wrench size={18} />项目约定未初始化</h2><p className="twb-muted">该项目尚未启用项目约定（不影响工作台内使用）；需要外部 Agent（Codex / Claude）按项目规则协作时，再补齐 README.md、AGENTS.md 与产品文档模板。新建项目会自动写入这三份文件。</p></div></div>
      {missingConventions.missing.length
        ? <><p className="twb-muted">缺少以下文件：</p><ul className="twb-plain-list">{missingConventions.missing.map(path => <li key={path}><code>{path}</code></li>)}</ul></>
        : <p className="twb-muted">三份约定文件尚未检查完整，刷新项目设置后重试。</p>}
    </section>}
    {!!registrationWarnings.length && <section className="twb-card" aria-label="项目登记异常">
      <div className="twb-section-head"><div><h2><Wrench size={18} />项目登记异常</h2><p className="twb-muted">工作区登记了这些项目但读取失败，已从项目清单跳过；修正目录或项目清单后刷新即可恢复，其他项目不受影响。</p></div></div>
      <ul className="twb-plain-list">{registrationWarnings.map(message => <li key={message}>{message}</li>)}</ul>
    </section>}
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />项目数据与 Python 解释器<Hint text="设置项目数据与测试运行环境。" /></h2></div></div>
      <ConnectionSettings form={form} resolvedRoot={workspace?.workspaceRoot} probe={command => store.probeExecutable(command)} onSaved={() => { void store.ensureWorkspaceManifest() }} />
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />项目默认设置<Hint text="设置打开工作台时的默认项目和新建项目位置。" /></h2></div></div>
      <div className="twb-req-fields">
        <Field title="默认项目"><select aria-label="默认项目" value={defaultProjectId} onChange={event => { setDefaultProjectId(event.target.value); setSaved(false) }}><option value="">不设置默认项目</option>{projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        <Field title="默认项目目录"><input aria-label="默认项目目录" value={projectsRoot} placeholder="留空时使用项目数据目录" onChange={event => { setProjectsRoot(event.target.value); setSaved(false) }} /></Field>
      </div>
      <div className="twb-inline-actions"><button className="twb-primary" disabled={!canSave || !dirty} title={!canSave ? '当前设置不可修改或正在保存。' : !dirty ? '没有需要保存的修改。' : undefined} onClick={() => { void submit() }}><Save size={15} />{busy ? '正在保存…' : saved ? '已保存' : '保存设置'}</button></div>
      <p className="twb-muted">默认项目目录留空时，新建项目会放在项目数据目录中；项目顺序：当前项目 → 默认项目 → 列表首个。</p>
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />项目目录迁移<Hint text="将项目移动到默认项目目录。执行前可先预览影响。" /></h2></div></div>
      <p className="twb-muted">修改默认项目目录后，请先保存再迁移。</p>
      <details className="twb-identity"><summary>目标位置</summary><code>{migrationTarget || '暂未设置'}</code></details>
      <div className="twb-inline-actions">
        <button disabled={!canSave || migrating || !migrationTarget} onClick={() => { void store.planProjectMigration(migrationTarget) }}>预览迁移计划</button>
        <button className="twb-primary" disabled={!canSave || migrating || !migration || migration.dryRun === false || migration.conflicts.length > 0 || migration.plan.every(row => row.status !== 'move')} onClick={() => { void store.migrateProjects(migrationTarget) }}>{migrating ? '正在处理…' : '执行迁移'}</button>
      </div>
      {migration && <table className="twb-settings-migration-table">
        <thead><tr><th>项目</th><th>状态</th><th>原位置</th><th>新位置</th></tr></thead>
        <tbody>
          {migration.plan.map(row => <tr key={row.projectId} className={row.status === 'conflict' ? 'twb-migration-conflict' : ''}>
            <td><strong>{projectName(row.projectId)}</strong><details className="twb-identity"><summary>项目信息</summary><code>{row.projectId}</code></details></td>
            <td>{row.status === 'move' ? '待迁移' : row.status === 'in-place' ? '已在目标位置' : '冲突'}</td>
            <td><code className="twb-path">{row.from}</code></td>
            <td><code className="twb-path">{row.to}</code>{row.reason && <span className="twb-muted"> {row.reason}</span>}</td>
          </tr>)}
        </tbody>
      </table>}
    </section>
    <section className="twb-card" aria-label="代码与文档的 Git 仓库">
      <div className="twb-section-head"><div><h2><GitBranch size={18} />代码与文档的 Git 仓库<Hint text="只读展示各目录的仓库状态；初始化与设置远端都不会提交或推送。" /></h2></div><div className="twb-flags"><button disabled={!state.project || !!gitBusy} onClick={() => { void store.loadProjectGit() }}><RefreshCw size={14} />刷新</button></div></div>
      {!state.project
        ? <p className="twb-muted">选择项目后查看 Git 拓扑。</p>
        : !gitView
          ? <p className="twb-muted">尚未读取到 Git 拓扑；读取失败的原因见页面上方提示，可点「刷新」重试。</p>
          : <>
            <p className="twb-muted">当前拓扑：{GIT_TOPOLOGY_LABELS[gitView.topology]}。这里只创建本地仓库或修改 origin，不提交、不推送。</p>
            <div className="twb-table-scroll"><table>
              <thead><tr><th>目录</th><th>仓库状态</th><th>origin 远端</th><th>操作</th></tr></thead>
              <tbody>{gitRows.map(row => <tr key={row.target}>
                <td>{row.label}</td>
                <td>{row.view.isRepository ? <>{row.view.branch || '已初始化'}<small>{row.view.dirty === null ? '未检查未提交变更' : row.view.dirty ? '有未提交变更' : '工作区干净'}</small></> : <span className="twb-muted">未初始化</span>}</td>
                <td>{row.view.remote ? <code className="twb-path">{row.view.remote}</code> : <span className="twb-muted">未设置</span>}{row.view.path && <details className="twb-identity"><summary>目录位置</summary><code>{row.view.path}</code></details>}</td>
                <td><div className="twb-inline-actions">
                  {!row.view.isRepository && <button disabled={!!gitBusy} onClick={() => { void runGitAction(`init:${row.target}`, () => store.initProjectGit(row.target)) }}>{gitBusy === `init:${row.target}` ? '正在初始化…' : '初始化仓库'}</button>}
                  <button disabled={!!gitBusy || !row.view.isRepository} onClick={() => setRemoteEdit({ target: row.target, value: row.view.remote || '' })}>{row.view.remote ? '修改远端' : '设置远端'}</button>
                </div></td>
              </tr>)}</tbody>
            </table></div>
            {remoteEdit && <div className="twb-req-fields">
              <Field title={`${GIT_TARGET_LABELS[remoteEdit.target]} 的 origin`}><input aria-label="Git 远端地址" value={remoteEdit.value} placeholder="git@github.com:owner/repo.git" onChange={event => setRemoteEdit({ ...remoteEdit, value: event.target.value })} /></Field>
              <div className="twb-inline-actions">
                <button className="twb-primary" disabled={!remoteEdit.value.trim() || !!gitBusy} onClick={() => { const next = remoteEdit; void runGitAction('remote', () => store.setProjectGitRemote(next.target, next.value.trim())) }}>{gitBusy === 'remote' ? '正在保存…' : '保存远端'}</button>
                <button disabled={!!gitBusy} onClick={() => setRemoteEdit(null)}>取消</button>
              </div>
              <p className="twb-muted">保存只写入 origin，不会推送，也不会改动已有提交。</p>
            </div>}
          </>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />项目列表<Hint text="项目名称、默认环境与位置；可在这里直接切换或移除。" /></h2></div><div className="twb-flags"><button onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button></div></div>
      {!projects.length ? <p className="twb-muted">当前还没有项目。</p> : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>默认环境</th><th>详细信息</th><th>操作</th></tr></thead><tbody>{projects.map(row => {
        const currentProject = state.filters.projectId === row.id
        return <tr key={row.id}><td><strong>{row.name}</strong>{row.id === workspace?.defaultProjectId && <span className="twb-muted"> · 默认</span>}</td><td>{currentProject ? <>{state.project?.defaultEnv || '未配置'}{state.project?.defaultEnv && <button className="twb-link" onClick={() => { store.updateFilters({ env: state.project?.defaultEnv || '' }); navigate('environments') }}>配置</button>}</> : <span className="twb-muted" title="默认环境只读取当前项目，切换项目后读取">暂不可用</span>}</td><td><details className="twb-identity"><summary>项目信息</summary><code>{row.id}</code><code>{row.projectRoot}</code></details></td><td><div className="twb-inline-actions"><button aria-label={currentProject ? `当前项目 ${row.name || row.id}` : `切换到 ${row.name || row.id}`} disabled={currentProject || busy} onClick={() => { void store.selectProject(row.id) }}>{currentProject ? '当前项目' : '切换'}</button><button aria-label={`移除 ${row.name || row.id}`} className="twb-danger" disabled={busy} onClick={() => store.openProjectDialog('remove', row.id)}><Trash2 size={14} />移除…</button></div></td></tr>
      })}</tbody></table></div>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Wrench size={18} />测试环境 ({environments.length})<Hint text="项目环境配置；连通性需单独检查。" /></h2></div><div className="twb-flags"><button disabled={!state.project} onClick={() => navigate('environments')}>环境管理</button></div></div>
      {!environments.length ? <p className="twb-muted">当前项目尚未配置测试环境。</p> : <ul className="twb-plain-list">{environments.map((env, index) => <li key={env.id}><strong>{env.isDefault ? '默认环境' : `环境 ${index + 1}`}</strong><span>{env.address || '未配置地址'}</span><details className="twb-identity"><summary>环境信息</summary><code>{env.id}</code></details><small className={env.error ? 'twb-tone-amber' : 'twb-muted'}>{env.error || '配置已读取，尚未检查连通性'}</small></li>)}</ul>}
      <p className="twb-muted">环境修改后，可在「环境管理」中重新检测并查看服务状态。</p>
    </section>
  </div>
}
