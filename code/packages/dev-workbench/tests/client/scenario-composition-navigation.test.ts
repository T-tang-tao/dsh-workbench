import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ContinueWorkButton } from '../../src/client/modules/ContinueWorkButton.tsx'
import type { WorkbenchRemote } from '../../src/client/api.ts'
import { ScenarioCompositionContext } from '../../src/scenarios/client/useScenarioComposition.ts'
import { describe, expect, it } from 'vitest'
import { compositionWrite, visibleScenarioIds } from '../../src/scenarios/client/composition-state.ts'
import type { ScenarioCompositionView } from '../../src/scenarios/composition.ts'

const view: ScenarioCompositionView = {
  workspaceRoot: 'opaque-workspace', projectId: 'A', workspaceRevision: 7, projectRevision: 2,
  workspaceRequestedIds: null, projectRequestedIds: ['testing'], effectiveRequestedIds: ['testing'],
  enabled: ['testing'], inherited: false, diagnostics: [], scenarioVersions: [{ id: 'testing', version: 1 }],
}

describe('workbench scenario composition navigation', () => {
  it('keeps personal display preferences within the confirmed Host composition', () => {
    expect(visibleScenarioIds(view, ['testing', 'development'])).toEqual(['testing'])
    expect(visibleScenarioIds(view, ['development'])).toEqual([])
    expect(visibleScenarioIds(undefined, ['testing'])).toEqual([])
  })

  it('binds saves to the requested scope and keeps none separate from inherit', () => {
    expect(compositionWrite('workspace', 'A', view, 'project', [])).toEqual({
      workspaceRoot: 'workspace', projectId: 'A', expectedWorkspaceRevision: 7, expectedProjectRevision: 2, requestedIds: [],
    })
    expect(compositionWrite('workspace', 'A', view, 'workspace', null)).toEqual({
      workspaceRoot: 'workspace', expectedWorkspaceRevision: 7, expectedProjectRevision: 0, requestedIds: null,
    })
    expect(() => compositionWrite('workspace', 'B', view, 'project', [])).toThrow(/项目/)
  })
})

describe('asset handoff choices', () => {
  function render(projectId: string, enabled: string[]) {
    const action = React.createElement(ContinueWorkButton, {
      api: {} as WorkbenchRemote,
      projectId: 'A', workspaceRoot: 'workspace', sourceType: 'defect', sourceId: 'D-1',
      title: '调查缺陷', description: '', goal: '定位问题', navigate: () => {}, notify: () => {},
    })
    return renderToStaticMarkup(React.createElement(ScenarioCompositionContext.Provider, {
      value: { workspaceRoot: 'workspace', projectId, enabled },
    }, action))
  }

  it('shows only enabled targets for the asset project', () => {
    const html = render('A', ['testing'])
    expect(html).toContain('value="testing"')
    expect(html).not.toContain('value="development"')
  })

  it('keeps the generic action when no matching project configuration is available', () => {
    const html = render('B', ['testing'])
    expect(html).toContain('续接到工作任务')
    expect(html).not.toContain('续接目标场景')
    expect(render('A', [])).not.toContain('续接目标场景')
  })
})
