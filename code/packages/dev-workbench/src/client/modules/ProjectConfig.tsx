import React, { useEffect, useState } from 'react'
import { FolderTree, Save, Settings2, Wrench } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { Field, type ModuleProps } from '../ui.js'
import { ConnectionSettings, type WorkbenchConfig } from './ConnectionSettings.js'

/**
 * 项目配置：侧栏第 6 项，承载全部配置入口。
 * 宿主连接设置（资产工作区根、Python 解释器）写插件配置表单；
 * 工作区默认项（默认项目、默认项目目录）写 DEV_WORKSPACE.yaml；
 * 存量项目迁移把已登记项目搬到默认项目目录，先预览再执行。
 */
export function ProjectConfig({ store, state, navigate, form }: ModuleProps & { form: ConfigForm<WorkbenchConfig> }) {
  const workspace = state.workspace
  const projects = workspace?.projects || []
  const [projectsRoot, setProjectsRoot] = useState(workspace?.projectsRoot || '')
  const [defaultProjectId, setDefaultProjectId] = useState(workspace?.defaultProjectId || '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => { setProjectsRoot(workspace?.projectsRoot || ''); setDefaultProjectId(workspace?.defaultProjectId || '') }, [workspace?.projectsRoot, workspace?.defaultProjectId])
  useEffect(() => { void store.loadEnvironments() }, [store, state.filters.projectId])
  const canSave = !!workspace?.configured && !!workspace.revision && !busy
  const dirty = !!workspace && (projectsRoot !== (workspace.projectsRoot || '') || defaultProjectId !== (workspace.defaultProjectId || ''))
  const submit = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true); setSaved(false)
    // 空串是「清除」语义：清单里删掉该键。传 undefined 会在 JSON 序列化时被丢掉，反而清除不了。
    try { const ok = await store.updateWorkspaceConfig({ projectsRoot, defaultProjectId }); if (ok) setSaved(true) }
    finally { setBusy(false) }
  }
  // 迁移目标取已保存的默认项目目录，避免用未落盘的输入去搬文件。
  const migrationTarget = (workspace?.projectsRoot || '').trim()
  const migration = state.migration
  const migrating = state.loading.includes('migration')
  const environments = state.environments?.environments || []
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />宿主连接设置</h2><p className="twb-muted">维护资产工作区根与 Python 解释器，写入 DSH 宿主保存的插件配置。</p></div></div>
      <ConnectionSettings form={form} resolvedRoot={workspace?.workspaceRoot} onSaved={() => { void store.loadWorkspace(true) }} />
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />工作区默认项</h2><p className="twb-muted">改动写入 DEV_WORKSPACE.yaml；清单是工作区级默认项的唯一真相源。</p></div></div>
      <div className="twb-req-fields">
        <Field title="默认项目"><select aria-label="默认项目" value={defaultProjectId} onChange={event => { setDefaultProjectId(event.target.value); setSaved(false) }}><option value="">不设置默认项目</option>{projects.map(row => <option key={row.id} value={row.id}>{row.id} · {row.name}</option>)}</select></Field>
        <Field title="默认项目目录（新建项目存放位置）"><input aria-label="默认项目目录" value={projectsRoot} placeholder="留空则使用工作区根；支持相对路径或绝对路径" onChange={event => { setProjectsRoot(event.target.value); setSaved(false) }} /></Field>
      </div>
      <div className="twb-inline-actions"><button className="twb-primary" disabled={!canSave || !dirty} onClick={() => { void submit() }}><Save size={15} />{busy ? '正在保存…' : saved ? '已保存' : '保存配置'}</button>{workspace?.revision && <span className="twb-muted twb-source">当前修订 · {workspace.revision.slice(0, 12)}</span>}</div>
      <p className="twb-muted"><code>DEV_WORKSPACE.yaml</code> 手改后刷新资产即可生效；默认项目目录留空表示新建项目落在工作区根。</p>
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />存量项目迁移</h2><p className="twb-muted">把现有不在默认项目目录下的项目移动到该目录。先预览再执行；执行后逐个项目校验完整性，任一失败会回滚。</p></div></div>
      <p className="twb-muted">迁移目标（已保存的默认项目目录）：<code>{migrationTarget || '未设置'}</code>。若刚在「工作区默认项」里改过目录，请先保存配置再迁移。</p>
      <div className="twb-inline-actions">
        <button disabled={!canSave || migrating || !migrationTarget} onClick={() => { void store.planProjectMigration(migrationTarget) }}>预览迁移计划</button>
        <button className="twb-primary" disabled={!canSave || migrating || !migration || migration.dryRun === false || migration.conflicts.length > 0 || migration.plan.every(row => row.status !== 'move')} onClick={() => { void store.migrateProjects(migrationTarget) }}>{migrating ? '正在处理…' : '执行迁移'}</button>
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
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><FolderTree size={18} />已登记项目 ({projects.length})</h2><p className="twb-muted">项目切换与新建、接入、移除都在内容顶部导航的「项目」下拉里完成。</p></div></div>
      {!projects.length ? <p className="twb-muted">当前工作区还没有登记项目。</p> : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>名称</th><th>项目根目录</th><th>默认环境</th></tr></thead><tbody>{projects.map(row => <tr key={row.id}><td><code>{row.id}</code>{row.id === workspace?.defaultProjectId && <span className="twb-muted"> · 默认</span>}</td><td>{row.name}</td><td><code>{row.projectRoot}</code></td><td>{state.project?.project.id === row.id ? (state.project?.defaultEnv || '未配置') : '切换项目后查看'}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Wrench size={18} />环境管理 ({environments.length})</h2><p className="twb-muted">环境定义读取项目 test_data/env-*.yaml；变量、HTTP 与数据库检查在环境抽屉里维护。</p></div><div className="twb-flags"><button disabled={!state.project} onClick={() => navigate('analysis')}>去测试分析体检</button></div></div>
      {!environments.length ? <p className="twb-muted">当前项目未读取到环境定义。</p> : <ul className="twb-plain-list">{environments.map(env => <li key={env.id}><code>{env.id}</code><span>{env.address || '未登记地址'}{env.isDefault ? ' · 默认环境' : ''}</span><small className="twb-muted">{env.error || '读取正常'}</small></li>)}</ul>}
      <p className="twb-muted">需要新增或修改环境时，先改项目 <code>test_data/env-*.yaml</code>，再回到「测试管理 → 测试分析」做配置检查与环境探活。</p>
    </section>
  </div>
}