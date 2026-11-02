import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BatchRequirementDialog } from '../../src/client/modules/BatchRequirementDialog.js'
import { ModuleManageDialog } from '../../src/client/modules/ModuleManageDialog.js'
import type { ModuleRow } from '../../src/shared/api.js'

const modules: ModuleRow[] = [
  { id: '项目管理', name: '项目管理', requirements: 0, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, declared: true },
  { id: '项目管理/需求管理', name: '需求管理', requirements: 0, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, declared: true },
]
const requirements = [{ id: 'DEV_WORKBENCH-PM-001' }]

describe('module management dialogs', () => {
  it('renders add-submodule and rename actions without writing files directly', () => {
    const html = renderToStaticMarkup(React.createElement(ModuleManageDialog, { modules, requirements, onAgent: () => {}, onClose: () => {} }))
    expect(html).toContain('模块管理')
    expect(html).toContain('新增子模块')
    expect(html).toContain('重命名模块')
    expect(html).toContain('调整模块顺序')
    expect(html).toContain('交给需求 Agent')
  })
  it('renders the batch requirement input and module selector', () => {
    const html = renderToStaticMarkup(React.createElement(BatchRequirementDialog, { modules, requirements, onAgent: () => {}, onClose: () => {} }))
    expect(html).toContain('批量写需求')
    expect(html).toContain('需求清单')
    expect(html).toContain('交给需求 Agent')
    expect(html).toContain('项目管理（分组）')
    expect(html).toContain('不指定，由 Agent 判断归属')
  })
})
