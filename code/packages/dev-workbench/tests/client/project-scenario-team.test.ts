import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isCurrentScenarioPreview, ScenarioExpectedFlow } from '../../src/client/modules/agentCenter/ProjectScenarioTeam.js'
import type { ScenarioCompositionView } from '../../src/scenarios/composition.js'
import type { ScenarioTicketPreview } from '../../src/superagent/shared/api.js'

const config: ScenarioCompositionView = {
  workspaceRoot: 'workspace-opaque', projectId: 'A', workspaceRevision: 4, projectRevision: 3,
  workspaceRequestedIds: null, projectRequestedIds: ['testing'], effectiveRequestedIds: ['testing'],
  enabled: ['testing'], inherited: false, diagnostics: [], scenarioVersions: [{ id: 'testing', version: 1 }],
}
const preview: ScenarioTicketPreview = {
  config, kind: 'automation', stages: ['analysis', 'development', 'testing'],
  primaryScenarioIds: ['testing'], requiredScenarioIds: ['testing'], diagnostics: [], resolution: 'resolved',
  steps: [
    { stepId: 'design', title: '测试设计', stage: 'analysis', scenarioIds: ['testing'], agentId: 'agent-tester' },
    { stepId: 'scripts', title: '编写测试脚本', stage: 'development', scenarioIds: ['testing'], agentId: 'agent-test-developer',
      preset: 'test-developer', dependsOn: ['design'] },
  ],
}

describe('project scenario team preview', () => {
  it('accepts only the request scope and both confirmed configuration revisions', () => {
    expect(isCurrentScenarioPreview(preview, config)).toBe(true)
    expect(isCurrentScenarioPreview(preview, { ...config, projectId: 'B' })).toBe(false)
    expect(isCurrentScenarioPreview(preview, { ...config, workspaceRoot: 'another-workspace' })).toBe(false)
    expect(isCurrentScenarioPreview(preview, { ...config, workspaceRevision: 5 })).toBe(false)
    expect(isCurrentScenarioPreview(preview, { ...config, projectRevision: 4 })).toBe(false)
    expect(isCurrentScenarioPreview({ ...preview, config: undefined }, config)).toBe(false)
  })

  it('does not connect adjacent cards when the current scenario has no dependency between them', () => {
    const [first, next] = preview.steps!
    const independent = { ...first, stepId: 'independent', title: '独立资料检查', dependsOn: [] }
    const html = renderToStaticMarkup(React.createElement(ScenarioExpectedFlow, {
      preview: { ...preview, steps: [first, independent, next] }, focused: 'scripts', onFocus: () => {},
    }))
    expect(html).toContain('独立资料检查')
    expect(html.match(/<path class="twb-team-edge/g)).toHaveLength(1)
    expect(html).toContain('前置 · 测试设计')
    expect(html).not.toContain('前置 · 独立资料检查')
  })

  it('renders Host dependencies and leaves a development stage in the testing scenario', () => {
    const html = renderToStaticMarkup(React.createElement(ScenarioExpectedFlow, {
      preview, focused: 'scripts', onFocus: () => {},
    }))
    expect(html).toContain('编写测试脚本')
    expect(html).toContain('Agent 团队画布')
    expect(html).toContain('twb-team-node')
    expect(html).toContain('twb-team-edge')
    expect(html).toContain('agent-test-developer')
    expect(html).toContain('前置 · 测试设计')
    expect(html).toContain('涉及场景 · 测试')
    expect(html).toContain('执行授权待核验')
    expect(html).not.toContain('涉及场景 · 开发')
  })
})
