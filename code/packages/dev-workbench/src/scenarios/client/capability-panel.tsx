import React, { useEffect, useState } from 'react'
import type { AgentCenterService, AgentCenterTeam } from '../../client/agentCenter.js'
import type { CapabilityView } from '../../superagent/shared/api.js'
import { Badge } from '../../client/ui.js'
import type { ScenarioDefinition } from '../registry.js'

/** A read-only projection from existing Host services. Missing telemetry is unknown, not unavailable. */
export function ScenarioCapabilityPanel({ scenario, service }: { scenario: ScenarioDefinition; service?: AgentCenterService }) {
  const [snapshot, setSnapshot] = useState<{ team?: AgentCenterTeam; catalog?: CapabilityView[]; errors: string[] }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setSnapshot(undefined)
    if (service) void Promise.allSettled([service.team(), service.catalog()] as const).then(([team, catalog]) => {
      if (!current) return
      setSnapshot({
        ...(team.status === 'fulfilled' ? { team: team.value } : {}),
        ...(catalog.status === 'fulfilled' ? { catalog: catalog.value } : {}),
        errors: [team, catalog].filter(item => item.status === 'rejected').map(item => item.status === 'rejected' ? String(item.reason) : ''),
      })
    })
    return () => { current = false }
  }, [service, attempt])
  const refs = scenario.capabilities
  return <div className="twb-scenario-capabilities">
    <p className="twb-muted">专业角色与工具的状态来自 Agent 中心。已声明的 Skills 与 Prompt 不代表当前会话已加载；工具调用仍需授权。</p>
    {service && !snapshot && <p role="status">正在读取团队与能力…</p>}
    {!service && <p role="status">Agent 中心未加载，运行状态未上报。</p>}
    {!!snapshot?.errors.length && <div role="alert" className="twb-alert"><span>{snapshot.errors.join('；')}</span><button type="button" onClick={() => setAttempt(value => value + 1)}>重试</button></div>}
    <h3>专业角色</h3>
    {(scenario.agents ?? []).map(id => {
      const agent = snapshot?.team?.agents.find(item => item.agentId === id)
      const status = !agent ? '未上报' : !agent.enabled || !agent.assignable ? '不可派发' : agent.runtimeStatus === 'busy' ? '忙碌' : agent.runtimeStatus === 'available' ? '可用' : '未上报'
      return <div className="twb-scenario-capability-row" key={id}><span>{agent?.name ?? id}</span><Badge tone={status === '可用' ? 'green' : status === '未上报' ? 'gray' : 'amber'}>{status}</Badge></div>
    })}
    {!!refs?.tools.length && <><h3>工具引用</h3>{refs.tools.map(id => {
      const tool = snapshot?.catalog?.find(item => item.capabilityId === 'tool:' + id)
      const status = !tool || tool.availability === 'unknown' ? '未上报' : tool.availability === 'available' ? '已登记' : '不可用'
      return <div className="twb-scenario-capability-row" key={id}><span>{tool?.name ?? id}</span><Badge tone={status === '已登记' ? 'green' : status === '未上报' ? 'gray' : 'amber'}>{status}</Badge></div>
    })}</>}
    {!!scenario.clientHandoffs?.length && <details><summary>既有页面 Agent 交接</summary><dl>{scenario.clientHandoffs.map(handoff => <React.Fragment key={handoff.id}><dt>{handoff.id}</dt><dd>{handoff.preset} · {handoff.prompt}</dd></React.Fragment>)}</dl></details>}
    {refs && <details><summary>场景声明的 Preset、Skills、Prompt 与任务类型</summary><dl>
      {([['Preset', refs.presets], ['Skills', refs.skills], ['Prompt', refs.prompts], ['任务类型', refs.workflowKinds]] as const).map(([label, values]) => <React.Fragment key={label}><dt>{label}</dt><dd>{values.join(' · ') || '无专属声明'}</dd></React.Fragment>)}
    </dl></details>}
  </div>
}
