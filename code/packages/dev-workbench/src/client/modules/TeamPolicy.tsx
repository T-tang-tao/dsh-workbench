import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bot, RefreshCw, Settings2, Wrench } from 'lucide-react'
import type { ProjectPolicy, PromptStateView, SavePromptsInput } from '../../shared/api.js'
import { PolicyEditor } from '../../superagent/client/PolicyEditor.js'
import { TeamPromptEditor } from '../../superagent/client/TeamPromptEditor.js'
import {
  RUNTIME_STATUS_LABEL, conventionRows, promptSectionRows, reviewerBindings, teamCounts,
  type AgentCenterTeam,
} from '../agentCenter.js'
import { Badge, Card, Empty, Hint, Loading, type ModuleProps } from '../ui.js'

/**
 * Agent 团队（Agent 中心 · 项目级页面）。
 *
 * 分两带，一眼看出归属：
 * - 通用（工作区级，所有项目共用）：运行摘要、运行成员、团队提示词（可编辑）。
 * - 本项目：项目身份、项目约定、项目上下文、项目策略（可编辑）。
 * 写操作全部走 `superagent.agentCenter` 门面，由 Host 做 human-only 与 revision CAS 校验；
 * 本页不另存一份策略、不静默覆盖。
 */

type Loadable<T> =
  | { status: 'absent'; value?: T }
  | { status: 'loading'; value?: T }
  | { status: 'ready'; value: T }
  | { status: 'error'; value?: T; error: string }

const TEAM_HINT = '工作区级：全部 Agent、并发上限、运行边界与团队提示词由所有项目共用；项目策略、项目约定与项目上下文只属于当前项目。'
const CONTEXT_HINT = '只读汇总：项目约定来自项目根 README.md / AGENTS.md 与资产侧产品文档模板；上下文计数来自项目资产快照。技术栈不在本页维护——Agent 执行时按项目 AGENTS.md 与代码自行读取。'

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }

export function TeamPolicy({ store, state, navigate, services }: ModuleProps) {
  const service = services?.agentCenter
  const projectId = state.filters.projectId
  const project = state.project
  const assets = state.assets

  const [team, setTeam] = useState<Loadable<AgentCenterTeam>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [prompts, setPrompts] = useState<Loadable<PromptStateView>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [policy, setPolicy] = useState<Loadable<ProjectPolicy>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [policySaving, setPolicySaving] = useState(false)
  const [policyError, setPolicyError] = useState<string>()
  const [savedRevision, setSavedRevision] = useState<number>()
  const [promptSaving, setPromptSaving] = useState(false)
  const [promptError, setPromptError] = useState<string>()
  const [memberQuery, setMemberQuery] = useState('')
  const [onlyAssignable, setOnlyAssignable] = useState(false)
  const teamGeneration = useRef(0)
  const policyGeneration = useRef(0)

  const loadTeam = useCallback(() => {
    if (!service) { setTeam({ status: 'absent' }); return }
    const token = ++teamGeneration.current
    setTeam(current => ({ status: 'loading', value: current.value }))
    void service.team()
      .then(value => { if (token === teamGeneration.current) setTeam({ status: 'ready', value }) })
      .catch(error => { if (token === teamGeneration.current) setTeam(current => ({ status: 'error', value: current.value, error: messageOf(error) })) })
  }, [service])

  const loadPrompts = useCallback(() => {
    if (!service) { setPrompts({ status: 'absent' }); return }
    setPrompts(current => ({ status: 'loading', value: current.value }))
    void service.prompts()
      .then(value => setPrompts({ status: 'ready', value }))
      .catch(error => setPrompts(current => ({ status: 'error', value: current.value, error: messageOf(error) })))
  }, [service])

  const loadPolicy = useCallback((id: string) => {
    if (!service || !id) { setPolicy({ status: 'absent' }); return }
    const token = ++policyGeneration.current
    setPolicy(current => ({ status: 'loading', value: current.value }))
    setPolicyError(undefined)
    void service.policy(id)
      .then(value => { if (token === policyGeneration.current) setPolicy({ status: 'ready', value }) })
      .catch(error => { if (token === policyGeneration.current) setPolicy(current => ({ status: 'error', value: current.value, error: messageOf(error) })) })
  }, [service])

  useEffect(() => { loadTeam(); loadPrompts() }, [loadTeam, loadPrompts])
  useEffect(() => { loadPolicy(projectId) }, [loadPolicy, projectId])
  // 项目上下文计数来自资产快照：资产读取较重，延后到首屏团队/策略渲染之后再读，避免与首屏请求争抢 Host。
  useEffect(() => {
    if (state.assets || typeof window === 'undefined') return
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible' && !store.getSnapshot().assets) void store.loadAssets()
    }, 400)
    return () => window.clearTimeout(timer)
  }, [store, state.assets])
  useEffect(() => () => { teamGeneration.current++; policyGeneration.current++ }, [])

  const savePolicy = useCallback(async (patch: Partial<ProjectPolicy>, expectedRevision: number) => {
    if (!service || !projectId) return
    setPolicySaving(true)
    setPolicyError(undefined)
    try {
      const next = await service.savePolicy(projectId, patch, expectedRevision)
      setPolicy({ status: 'ready', value: next })
      setSavedRevision(next.revision)
      store.notify(`项目策略已保存（revision ${next.revision}）；对进行中的任务立即生效。`)
    } catch (error) {
      setPolicyError(messageOf(error))
    } finally {
      setPolicySaving(false)
    }
  }, [service, projectId, store])

  const savePrompts = useCallback(async (input: SavePromptsInput) => {
    if (!service) return
    setPromptSaving(true)
    setPromptError(undefined)
    try {
      const next = await service.savePrompts(input)
      setPrompts({ status: 'ready', value: next })
      store.notify(`团队提示词已保存（v${next.current.revision}）。`)
    } catch (error) {
      setPromptError(messageOf(error))
    } finally {
      setPromptSaving(false)
    }
  }, [service, store])

  const agents = team.value?.agents ?? []
  const counts = useMemo(() => teamCounts(agents), [agents])
  const bindings = useMemo(() => reviewerBindings(agents), [agents])
  const members = useMemo(() => agents.filter(agent => {
    if (onlyAssignable && !(agent.enabled && agent.assignable)) return false
    const text = memberQuery.trim().toLowerCase()
    return !text || [agent.name, agent.preset, agent.domain, ...agent.tags].some(value => value?.toLowerCase().includes(text))
  }), [agents, memberQuery, onlyAssignable])
  const conventions = conventionRows(project?.conventions)
  const summary = assets?.summary

  if (!service) {
    return <div className="twb-module"><section className="twb-card" aria-label="Agent 团队">
      <div className="twb-section-head"><div><h2><Bot size={18} />Agent 团队<Hint text={TEAM_HINT} /></h2></div></div>
      <div className="twb-alert" role="status">
        <AlertTriangle size={15} />
        <span>SuperAgent 服务未加载，团队运行现状与项目策略暂时不可用；工作、项目空间不受影响。</span>
        <button onClick={() => { void services?.openSuperagent?.() }}><Bot size={14} />打开 SuperAgent 看板</button>
      </div>
    </section></div>
  }

  return <div className="twb-module">
    <Card title={<><Bot size={18} />工作区级 · 全部 Agent</>} hint={TEAM_HINT}
      actions={<button aria-label="重新读取团队运行现状" disabled={team.status === 'loading'} onClick={loadTeam}>
        <RefreshCw size={14} className={team.status === 'loading' ? 'twb-spin' : ''} />刷新
      </button>}>
      <p className="twb-muted">所有项目共用；项目如何推进由下面的「本项目规则」决定。</p>
      {team.status === 'error' && <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>团队运行现状读取失败：{team.error}</span><button onClick={loadTeam}>重试</button></div>}
      <div className="twb-asset-filters">
        <label className="twb-search"><span className="twb-sr-only">搜索运行成员</span>
          <input aria-label="搜索运行成员" value={memberQuery} placeholder="搜索名称、Preset 或标签" onChange={event => setMemberQuery(event.target.value)} />
        </label>
        <label className="twb-field"><span>只看可派发</span>
          <input type="checkbox" checked={onlyAssignable} onChange={event => setOnlyAssignable(event.target.checked)} />
        </label>
      </div>
      {team.status === 'loading' && members.length === 0 ? <Loading label="正在读取运行成员…" /> : members.length === 0
        ? <Empty title="没有匹配的运行成员"><p>清空搜索或关闭「只看可派发」后重试。</p></Empty>
        : <div className="twb-table-scroll"><table>
          <thead><tr><th>名称</th><th>Preset</th><th>领域</th><th>标签</th><th>可派发</th><th>状态</th></tr></thead>
          <tbody>{members.map(agent => <tr key={agent.agentId}>
            <td><strong>{agent.name}</strong><code>{agent.agentId}</code></td>
            <td><code>{agent.preset}</code></td>
            <td>{agent.domain}</td>
            <td>{agent.tags.join(' · ') || '——'}</td>
            <td><Badge tone={agent.enabled && agent.assignable ? 'blue' : 'gray'}>{agent.enabled && agent.assignable ? '可派发' : '不可派发'}</Badge></td>
            <td><Badge tone={agent.runtimeStatus === 'busy' ? 'amber' : agent.runtimeStatus === 'available' ? 'green' : 'gray'}>
              {agent.enabled ? RUNTIME_STATUS_LABEL[agent.runtimeStatus] : '已停用'}
            </Badge></td>
          </tr>)}</tbody>
        </table></div>}

      <div className="twb-metrics twb-agent-metrics" aria-label="团队运行摘要">
        <div className="twb-metric twb-metric-gray"><span>运行成员</span><strong>{counts.members}</strong><p>可派发 {counts.assignable} · 执行中 {counts.busy}</p></div>
        <div className="twb-metric twb-metric-blue"><span>全局并发上限</span><strong>{team.value?.maxConcurrentWorkers ?? '暂不可用'}</strong><p>Host 配置的 Worker 槽位</p></div>
        <div className="twb-metric twb-metric-gray"><span>项目级并发</span><strong>{team.value?.capabilities.projectWorkerLimit ? '已接入' : '未接入'}</strong><p>当前只按全局槽位排队</p></div>
        {bindings.map(binding => <div className={`twb-metric ${binding.bound ? 'twb-metric-green' : 'twb-metric-amber'}`} key={binding.key}>
          <span>{binding.label}</span><strong>{binding.bound ? '已绑定' : '未绑定'}</strong><p>{binding.bound ? binding.name : '请启用固定 Reviewer'}</p>
        </div>)}
      </div>
      <p className="twb-muted">
        运行边界：主控模型继承 {team.value?.capabilities.orchestratorModelInheritance ? '已接入' : '未接入'} · 角色模型覆盖 {team.value?.capabilities.roleModelOverride ? '已接入' : '未接入'} · 自动推送 {team.value?.capabilities.autoPush ? '已接入' : '未接入'} · 自动合并 {team.value?.capabilities.autoMerge ? '已接入' : '未接入'}
      </p>

      <Card title="团队提示词" hint="工作区级：所有项目共用三段提示词；保存生成不可变版本。">
        {prompts.status === 'absent'
          ? <p className="twb-muted">SuperAgent 服务未加载，提示词不可用。</p>
          : <TeamPromptEditor
            state={prompts.value}
            loading={prompts.status === 'loading'}
            error={prompts.status === 'error' ? prompts.error : undefined}
            saving={promptSaving}
            saveError={promptError}
            onReload={loadPrompts}
            onSave={savePrompts}
          />}
      </Card>
    </Card>

    <Card title={<><Wrench size={18} />本项目规则</>} hint={CONTEXT_HINT}
      actions={<div className="twb-inline-actions">
        <button disabled={!projectId} onClick={() => { void services?.openSuperagent?.(projectId) }}><Bot size={14} />打开本项目主控</button>
        <button onClick={() => navigate('config')}><Settings2 size={14} />打开工作台配置</button>
      </div>}>
      {!projectId
        ? <Empty title="还没有选择项目"><p>在工具栏项目选择器中选择项目后，查看该项目的策略、约定与上下文。</p></Empty>
        : <>
          <dl className="twb-agent-facts">
            <div><dt>项目</dt><dd>{project?.project.name ?? projectId}</dd></div>
            <div><dt>根目录</dt><dd><code>{project?.project.projectRoot || '未读取'}</code></dd></div>
            <div><dt>清单 revision</dt><dd><code>{project?.revision ? project.revision.slice(0, 8) : '未读取'}</code></dd></div>
          </dl>
          <section className="twb-agent-conventions" aria-label="项目约定">
            <h3>项目约定</h3>
            {!conventions
              ? <p className="twb-muted">未检查：后端尚未投影项目约定；这不代表三份文件齐备。</p>
              : <ul className="twb-plain-list">{conventions.map(row => <li key={row.path}>
                <Badge tone={row.present ? 'green' : 'red'}>{row.present ? '存在' : '缺失'}</Badge> <code>{row.path}</code>
              </li>)}</ul>}
            <p className="twb-muted">Agent 执行时按项目 AGENTS.md、模块索引与 GLOSSARY.md 读取规则；技术栈由这些文件与代码决定，本页不复制一份会过期的字段。</p>
          </section>
          <section className="twb-agent-project-context" aria-label="项目上下文">
            <h3>项目上下文</h3>
            {summary
              ? <p className="twb-muted">模块 {assets?.modules.length ?? 0} · 需求 {summary.requirements} · 功能用例 {summary.functionalCases}</p>
              : <p className="twb-muted">暂不可用：项目资产快照尚未读取；读取失败时不会显示为 0。</p>}
          </section>
          <Card title="项目策略" hint="只读版本来自 Host；保存带 expectedRevision，冲突时保留草稿并要求重新读取。">
            <PolicyEditor
              policy={policy.value}
              loading={policy.status === 'loading'}
              loadError={policy.status === 'error' ? policy.error : undefined}
              capabilities={team.value?.capabilities}
              agents={agents}
              saving={policySaving}
              error={policyError}
              savedRevision={savedRevision}
              onSave={savePolicy}
              onReload={() => loadPolicy(projectId)}
            />
          </Card>
        </>}
      <p className="twb-muted">团队提示词段落：{promptSectionRows(prompts.value?.current.sections).map(row => row.label).join(' / ')}。</p>
    </Card>
  </div>
}
