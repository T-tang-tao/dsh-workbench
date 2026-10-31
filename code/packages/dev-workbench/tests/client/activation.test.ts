import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { activationCoverageGate } from '../../src/client/activation.js'
import { RequirementActivateDialog } from '../../src/client/modules/RequirementActivateDialog.js'
import type { RequirementRow } from '../../src/shared/api.js'

function requirement(overrides: Partial<RequirementRow> = {}): RequirementRow {
  return {
    id: 'REQ-1', title: '需求台账是真相源', description: '', module: '项目管理/需求管理', risk: 'high', status: 'draft',
    source: 'docs/功能模块/requirements.yaml', caseIds: [], acceptanceCriteria: [], ...overrides,
  }
}
function render(row: RequirementRow): string {
  return renderToStaticMarkup(React.createElement(RequirementActivateDialog, { requirement: row, onAgent: () => {}, onClose: () => {} }))
}

describe('启用前的覆盖预检', () => {
  it('高风险需求零覆盖时给出阻塞提示：启用后门禁必然失败', () => {
    const gate = activationCoverageGate(requirement())
    expect(gate?.blocking).toBe(true)
    expect(gate?.message).toContain('质量门禁直接 FAIL')
  })
  it('critical 风险与 high 同样阻塞', () => {
    expect(activationCoverageGate(requirement({ risk: 'critical' }))?.blocking).toBe(true)
  })
  it('风险不高时只提示不阻塞', () => {
    const gate = activationCoverageGate(requirement({ risk: 'medium' }))
    expect(gate?.blocking).toBe(false)
    expect(gate?.message).toContain('不会触发高风险零覆盖门禁')
  })
  it('需求被用例引用后不再提示', () => {
    expect(activationCoverageGate(requirement({ caseIds: ['FUNC-1'] }))).toBeNull()
  })
  it('只关联验收标准、没有用例引用需求的，仍算零覆盖（与审计矩阵 req_to_cases 同口径）', () => {
    const row = requirement({ acceptanceCriteria: [{ id: 'REQ-1-AC-1', text: '可观测', caseIds: ['FUNC-1'] }] })
    expect(activationCoverageGate(row)?.blocking).toBe(true)
  })
  it('弹窗把阻塞风险渲染成警示并要求勾选确认，主按钮默认不可提交', () => {
    const html = render(requirement())
    expect(html).toContain('twb-activate-gate twb-blocking')
    expect(html).toContain('已知晓高风险零覆盖门禁风险')
    expect(html).toContain('disabled')
  })
  it('有覆盖弹窗不渲染警示', () => {
    const html = render(requirement({ caseIds: ['FUNC-1'] }))
    expect(html).not.toContain('twb-activate-gate')
    expect(html).not.toContain('已知晓高风险零覆盖门禁风险')
  })
})
