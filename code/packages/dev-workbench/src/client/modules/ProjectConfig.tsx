import React, { useEffect, useState } from 'react'
import { Code, FolderTree, Plus, Save, Settings2, Trash2, Wrench } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { Field, type ModuleProps } from '../ui.js'
import { ConnectionSettings, type WorkbenchConfig } from './ConnectionSettings.js'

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
  // 研发模式是项目级设置：值来自当前项目清单快照，保存后随快照刷新。
  const projectView = state.project
  const development = projectView?.development ?? 'required'
  const [developmentMode, setDevelopmentMode] = useState<'required' | 'none'>(development)
  const [savingDevelopment, setSavingDevelopment] = useState(false)
  useEffect(() => { setDevelopmentMode(development) }, [projectView?.project.id, development])
  const canSave = !!workspace?.configured && !!workspace.revision && !busy
  const dirty = !!workspace && (projectsRoot !== (workspace.projectsRoot || '') || defaultProjectId !== (workspace.defaultProjectId || ''))
  const submit = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true); setSaved(false)
    // 空串表示清除对应的默认项。
    try { const ok = await store.updateWorkspaceConfig({ projectsRoot, defaultProjectId }); if (ok) setSaved(true) }
    finally { setBusy(false) }
  }
  const saveDevelopment = async (): Promise<void> => {
    setSavingDevelopment(true)
    try { await store.saveProjectSettings(developmentMode) } finally { setSavingDevelopment(false) }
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
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />项目数据与 Python 解释器</h2><p className="twb-muted">设置项目数据与测试运行环境。</p></div></div>
      <ConnectionSettings form={form} resolvedRoot={workspace?.workspaceRoot} probe={command => store.probeExecutable(command)} onSaved={() => { void store.ensureWorkspaceManifest() }} />
    </section>
    <section className="twb-card" aria-label="研发模式"><div className="twb-section-head"><div><h2><Code size={18} />研发模式</h2><p className="twb-muted">当前项目：{projectView ? projectView.project.name || projectView.project.id : '未选择项目'}。</p></div></div>
      {!projectView
        ? <p className="twb-muted">先在顶部选择一个项目，再设置这个项目是否需要开发。</p>
        : <>
          <div className="twb-req-fields">
            <Field title="这个项目需要写代码吗">
              <select aria-label="项目研发模式" value={developmentMode} onChange={event => { setDevelopmentMode(event.target.value === 'none' ? 'none' : 'required') }}>
                <option value="required">需要开发</option>
                <option value="none">不需要开发</option>
              </select>
            </Field>
          </div>
          <div className="twb-inline-actions"><button className="twb-primary" disabled={savingDevelopment || developmentMode === development} onClick={() => { void saveDevelopment() }}><Save size={15} />{savingDevelopment ? '正在保存…' : developmentMode === development ? '已生效' : '保存研发模式'}</button></div>
          <p className="twb-muted">需要开发：需求基线后先落技术方案，再进入功能用例；不需要开发：直接做功能用例。</p>
        </>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />项目默认设置</h2><p className="twb-muted">设置打开工作台时的默认项目和新建项目位置。</p></div></div>
      <div className="twb-req-fields">
        <Field title="默认项目"><select aria-label="默认项目" value={defaultProjectId} onChange={event => { setDefaultProjectId(event.target.value); setSaved(false) }}><option value="">不设置默认项目</option>{projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        <Field title="默认项目目录"><input aria-label="默认项目目录" value={projectsRoot} placeholder="留空时使用项目数据目录" onChange={event => { setProjectsRoot(event.target.value); setSaved(false) }} /></Field>
      </div>
      <div className="twb-inline-actions"><button className="twb-primary" disabled={!canSave || !dirty} title={!canSave ? '当前设置不可修改或正在保存。' : !dirty ? '没有需要保存的修改。' : undefined} onClick={() => { void submit() }}><Save size={15} />{busy ? '正在保存…' : saved ? '已保存' : '保存设置'}</button></div>
      <p className="twb-muted">默认项目目录留空时，新建项目会放在项目数据目录中；项目顺序：当前项目 → 默认项目 → 列表首个。</p>
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />项目目录迁移</h2><p className="twb-muted">将项目移动到默认项目目录。执行前可先预览影响。</p></div></div>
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
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />项目列表</h2><p className="twb-muted">项目名称、默认环境与位置；可在这里直接切换或移除。</p></div><div className="twb-flags"><button onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button></div></div>
      {!projects.length ? <p className="twb-muted">当前还没有项目。</p> : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>默认环境</th><th>详细信息</th><th>操作</th></tr></thead><tbody>{projects.map(row => {
        const currentProject = state.filters.projectId === row.id
        return <tr key={row.id}><td><strong>{row.name}</strong>{row.id === workspace?.defaultProjectId && <span className="twb-muted"> · 默认</span>}</td><td>{currentProject ? (state.project?.defaultEnv || '未配置') : <span className="twb-muted" title="默认环境只读取当前项目，切换项目后读取">暂不可用</span>}</td><td><details className="twb-identity"><summary>项目信息</summary><code>{row.id}</code><code>{row.projectRoot}</code></details></td><td><div className="twb-inline-actions"><button aria-label={currentProject ? `当前项目 ${row.name || row.id}` : `切换到 ${row.name || row.id}`} disabled={currentProject || busy} onClick={() => { void store.selectProject(row.id) }}>{currentProject ? '当前项目' : '切换'}</button><button aria-label={`移除 ${row.name || row.id}`} className="twb-danger" disabled={busy} onClick={() => store.openProjectDialog('remove', row.id)}><Trash2 size={14} />移除…</button></div></td></tr>
      })}</tbody></table></div>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Wrench size={18} />测试环境 ({environments.length})</h2><p className="twb-muted">项目环境配置；连通性需单独检查。</p></div><div className="twb-flags"><button disabled={!state.project} onClick={() => navigate('analysis')}>环境检查</button></div></div>
      {!environments.length ? <p className="twb-muted">当前项目尚未配置测试环境。</p> : <ul className="twb-plain-list">{environments.map((env, index) => <li key={env.id}><strong>{env.isDefault ? '默认环境' : `环境 ${index + 1}`}</strong><span>{env.address || '未配置地址'}</span><details className="twb-identity"><summary>环境信息</summary><code>{env.id}</code></details><small className={env.error ? 'twb-tone-amber' : 'twb-muted'}>{env.error || '配置已读取，尚未检查连通性'}</small></li>)}</ul>}
      <p className="twb-muted">环境修改后，可在「测试分析」中检查配置与连通性。</p>
    </section>
  </div>
}
