import React, { useEffect, useState } from 'react'
import { FolderTree, Save, Settings2, Wrench } from 'lucide-react'
import { Field, type ModuleProps } from '../ui.js'

/** 项目配置：工作区级默认项整页维护，替代原来的抽屉；迁移仍留在 DSH 设置。 */
export function ProjectConfig({ store, state, navigate }: ModuleProps) {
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
    try { const ok = await store.updateWorkspaceConfig({ projectsRoot, defaultProjectId: defaultProjectId || undefined }); if (ok) setSaved(true) }
    finally { setBusy(false) }
  }
  const environments = state.environments?.environments || []
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><Settings2 size={18} />工作区默认项</h2><p className="twb-muted">改动写入 DEV_WORKSPACE.yaml；资产工作区与 Python 解释器仍由 DSH 设置维护。</p></div></div>
      <div className="twb-req-fields">
        <Field title="资产工作区根（只读，绝对路径）"><input disabled value={workspace?.workspaceRoot || ''} placeholder="在 DSH 设置中配置" /></Field>
        <Field title="默认项目"><select aria-label="默认项目" value={defaultProjectId} onChange={event => { setDefaultProjectId(event.target.value); setSaved(false) }}><option value="">不设置默认项目</option>{projects.map(row => <option key={row.id} value={row.id}>{row.id} · {row.name}</option>)}</select></Field>
        <Field title="默认项目目录（新建项目存放位置）"><input aria-label="默认项目目录" value={projectsRoot} placeholder="留空则使用工作区根；支持相对路径或绝对路径" onChange={event => { setProjectsRoot(event.target.value); setSaved(false) }} /></Field>
      </div>
      <div className="twb-inline-actions"><button className="twb-primary" disabled={!canSave || !dirty} onClick={() => { void submit() }}><Save size={15} />{busy ? '正在保存…' : saved ? '已保存' : '保存配置'}</button>{workspace?.revision && <span className="twb-muted twb-source">当前修订 · {workspace.revision.slice(0, 12)}</span>}</div>
      <p className="twb-muted">迁移所有已登记项目到上述目录：前往 DSH 设置 → 开发工作台，在「存量项目迁移」中先预览再执行。<code>DEV_WORKSPACE.yaml</code> 是工作区唯一真相源，手改后刷新资产即可生效。</p>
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
