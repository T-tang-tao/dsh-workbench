import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { errorText } from '../../src/client/api.js'
import { ScenarioCompositionService, type ScenarioCompositionRecord } from '../../src/scenarios/composition.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { Pagination, Status } from '../../src/client/ui.js'

describe('error localisation patterns', () => {
  it('explains unavailable Host methods without masking unrelated failures', () => {
    for (const call of ['api.gitEnvCheck', 'this.api.releases', 'store2.api.files', 'this.service.boards', 'service2.runCenter']) {
      const hint = errorText(new TypeError(call + ' is not a function'))
      expect(hint).toContain('刷新')
      expect(hint).toContain('宿主版本')
      expect(hint).not.toContain(call)
    }
    for (const message of ['local.format is not a function', '无权读取项目', 'api.files is not a function in example']) {
      expect(errorText(message)).toBe(message)
    }
  })

  it('turns a missing interpreter into an actionable Chinese hint', () => {
    const text = errorText('subprocess-local: command "python3.13" was not found on PATH')
    expect(text).toContain('找不到可执行命令「python3.13」')
    expect(text).toContain('项目配置')
    expect(text).not.toContain('subprocess-local')
  })

  it('localises a manifest identity mismatch', () => {
    const text = errorText('run manifest identity mismatch: expected abc got def')
    expect(text).toContain('运行记录与产物清单不一致')
    expect(text).not.toContain('identity mismatch: expected')
  })

  it('turns the workspace containment rejection into an actionable Chinese hint', () => {
    const text = errorText('sourcePath must stay within the configured workspace: D:\\Code\\repo (workspace: D:\\Code\\repo\\workspace)')
    expect(text).toContain('所选目录必须位于项目数据目录内')
    expect(text).toContain('D:\\Code\\repo')
    expect(text).toContain('项目数据目录：D:\\Code\\repo\\workspace')
    expect(text).toContain('TEST_PROJECT.yaml')
    expect(text).not.toContain('must stay within')
  })

  it('keeps a non-path field name readable when the same rule fires elsewhere', () => {
    const text = errorText('assetsDir must stay within the configured workspace: D:\\other\\docs')
    expect(text).toContain('资产目录必须位于项目数据目录内')
    expect(text).toContain('项目配置 → 连接设置')
    expect(text).not.toContain('must stay within')
  })

  it('turns a workspace-root sourcePath rejection into an actionable Chinese hint', () => {
    const text = errorText('sourcePath cannot be the workspace root: D:\\Code\\repo\\workspace')
    expect(text).toContain('所选目录就是项目数据目录本身')
    expect(text).toContain('TEST_PROJECT.yaml')
    expect(text).toContain('项目配置 → 连接设置')
    expect(text).not.toContain('cannot be the workspace root')
  })

  it('explains a rejected stale scenario save while preserving the committed configuration', async () => {
    const rows = new Map<string, ScenarioCompositionRecord>()
    const service = new ScenarioCompositionService(scenarioRegistry, {
      get: key => rows.get(key),
      put: async (key, value) => { rows.set(key, structuredClone(value)) },
    })
    const request = { workspaceRoot: 'workspace', projectId: 'A', expectedWorkspaceRevision: 0, expectedProjectRevision: 0 }
    await service.write({ ...request, requestedIds: ['requirements'] })
    let text = ''
    try { await service.write({ ...request, requestedIds: ['testing'] }) }
    catch (error) { text = errorText(error) }
    expect(service.read('workspace', 'A').enabled).toEqual(['requirements'])
    expect(text).toContain('场景组合已在其他页面更新')
    expect(text).toContain('本次保存未生效')
    expect(text).toContain('重新读取')
    expect(text).not.toContain('workspace=')
    expect(errorText('Scenario composition scope mismatch')).toBe('Scenario composition scope mismatch')
  })

  it('strips an internal prefix when no rule matches', () => {
    expect(errorText('engine: 引擎已停止')).toBe('引擎已停止')
    expect(errorText('普通失败原因')).toBe('普通失败原因')
  })
})

describe('status vocabulary', () => {
  it('renders the unfinished run state in Chinese', () => {
    expect(renderToStaticMarkup(React.createElement(Status, { value: 'incomplete' }))).toContain('未完成')
  })

  it('keeps unknown values visible instead of hiding them', () => {
    expect(renderToStaticMarkup(React.createElement(Status, { value: 'weird-state' }))).toContain('weird-state')
  })
})

describe('pagination', () => {
  it('stays hidden while everything fits on one page', () => {
    expect(renderToStaticMarkup(React.createElement(Pagination, { offset: 0, count: 9, total: 9, limit: 20, onChange: () => {} }))).toBe('')
    expect(renderToStaticMarkup(React.createElement(Pagination, { offset: 0, count: 0, total: 0, limit: 20, onChange: () => {} }))).toBe('')
  })

  it('appears once there is a second page', () => {
    const html = renderToStaticMarkup(React.createElement(Pagination, { offset: 0, count: 20, total: 45, limit: 20, onChange: () => {} }))
    expect(html).toContain('1–20')
    expect(html).toContain('45')
  })
})
