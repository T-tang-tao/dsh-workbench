import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AgentView } from '../../src/superagent/shared/api.js'
import { AgentProfile } from '../../src/client/modules/agentCenter/AgentProfile.js'
import { TeamCanvas } from '../../src/client/modules/agentCenter/TeamCanvas.js'
import { teamCanvasView } from '../../src/client/modules/agentCenter/teamCanvasView.js'

function agent(overrides: Partial<AgentView> & Pick<AgentView, 'agentId' | 'name'>): AgentView {
  return {
    description: '职责说明',
    domain: 'test',
    tags: ['alpha', 'beta'],
    preset: 'preset',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
    ...overrides,
  }
}

const AGENTS: AgentView[] = [
  agent({ agentId: 'agent-orchestrator', name: '主控 Agent', preset: 'workbench-orchestrator', assignable: false }),
  agent({ agentId: 'agent-product', name: '产品/需求 Agent', preset: 'requirement-engineer' }),
  agent({ agentId: 'agent-architect', name: '方案/架构 Agent', preset: 'development-engineer' }),
  agent({ agentId: 'agent-developer', name: '开发 Agent', preset: 'development-engineer' }),
  agent({ agentId: 'agent-tester', name: '测试 Agent', preset: 'dev-workbench' }),
  agent({ agentId: 'agent-requirement-reviewer', name: '需求审核 Agent', preset: 'requirement-reviewer' }),
  agent({ agentId: 'agent-code-reviewer', name: '代码审核 Agent', preset: 'code-reviewer' }),
  agent({ agentId: 'agent-uiux', name: 'UI/UX 设计工程师', preset: 'uiux-design-engineer' }),
]

describe('team canvas projection', () => {
  it('projects 1 orchestrator + 4 delivery + 2 review + 1 cross without fake members', () => {
    const view = teamCanvasView(AGENTS)
    expect(view.orchestrator?.displayName).toBe('SuperAgent')
    expect(view.orchestrator?.statusLabel).toBe('不可派发')
    const byId = new Map(view.groups.map(group => [group.id, group]))
    expect(byId.get('delivery')?.members.map(member => member.agentId)).toEqual([
      'agent-product', 'agent-uiux', 'agent-architect', 'agent-developer', 'agent-tester',
    ])
    expect(byId.get('review')?.members.map(member => member.agentId)).toEqual([
      'agent-requirement-reviewer', 'agent-code-reviewer',
    ])
    expect(byId.get('cross')).toBeUndefined()
    expect(byId.get('other')).toBeUndefined()
    expect(byId.get('delivery')?.members.find(member => member.agentId === 'agent-uiux')?.statusLabel).toBe('条件派发')
    expect(view.groups.flatMap(group => group.members)).toHaveLength(7)
  })

  it('renders identity and collaboration only; no Ticket, run queue or extension chips', () => {
    const view = teamCanvasView(AGENTS)
    const html = renderToStaticMarkup(React.createElement(TeamCanvas, {
      view, selectedId: 'agent-orchestrator', loading: false, onSelect: () => {}, onRuntime: () => {}, onRetry: () => {},
    }))
    expect(html).toContain('SuperAgent')
    expect(html).toContain('交付链')
    expect(html).toContain('独立审核')
    expect(html).toContain('条件派发')
    expect(html).toContain('UI/UX')
    expect(html).not.toContain('跨职能')
    expect(html).not.toContain('REQ-')
    expect(html).not.toContain('队列')
    expect(html).not.toContain('Ticket')
  })

  it('opens an identity-first profile with a separate extension tab and unknown extension state', () => {
    const view = teamCanvasView(AGENTS)
    const html = renderToStaticMarkup(React.createElement(AgentProfile, {
      member: view.orchestrator!, onClose: () => {}, onRuntime: () => {}, onOpenExtensions: () => {},
    }))
    expect(html).toContain('SuperAgent')
    expect(html).toContain('概览')
    expect(html).toContain('扩展')
    expect(html).toContain('Preset')
    expect(html).toContain('运行状态')
    expect(html).not.toContain('REQ-')
  })
})
