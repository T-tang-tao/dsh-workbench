import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ModuleTree } from '../../src/client/modules/ModuleTree.js'
import { ModuleSelect } from '../../src/client/modules/ModuleSelect.js'
import type { ModuleRow } from '../../src/shared/api.js'

const row = (id: string, requirements = 0): ModuleRow => ({ id, name: id, requirements, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, declared: true })

describe('hierarchical module tree', () => {
  it('counts parent rows from the all-requirement counts map', () => {
    const modules = [row('项目管理'), row('项目管理/需求管理'), row('项目管理/方案审阅')]
    const html = renderToStaticMarkup(React.createElement(ModuleTree, { modules, selected: '', onSelect: () => {}, counts: { '项目管理/需求管理': 6, '项目管理/方案审阅': 2 } }))
    expect(html).toContain('项目管理')
    expect(html).toContain('twb-tree-count">8<')
  })
  it('falls back to ModuleRow.requirements when no counts are supplied', () => {
    const html = renderToStaticMarkup(React.createElement(ModuleTree, { modules: [row('网关', 4)], selected: '', onSelect: () => {} }))
    expect(html).toContain('twb-tree-count">4<')
  })
  it('renders hierarchical module options with group and indentation labels', () => {
    const html = renderToStaticMarkup(React.createElement(ModuleSelect, { modules: [row('项目管理'), row('项目管理/需求管理')], value: '', onChange: () => {}, ariaLabel: '目标模块', emptyLabel: '请选择模块' }))
    expect(html).toContain('请选择模块')
    expect(html).toContain('项目管理（分组）')
    expect(html).toContain('　需求管理')
  })
})
