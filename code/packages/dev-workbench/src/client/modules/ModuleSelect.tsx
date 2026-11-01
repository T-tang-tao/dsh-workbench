import React from 'react'
import type { ModuleRow } from '../../shared/api.js'

/** 模块路径工具：层级用 / 分隔，父模块在前，子模块缩进显示。 */
export function moduleDepth(id: string): number { return Math.max(0, id.split('/').filter(Boolean).length - 1) }
export function moduleLeaf(id: string): string { return id.split('/').filter(Boolean).pop() || id }
export function isGroupModule(modules: readonly ModuleRow[], id: string): boolean { return modules.some(row => row.id.startsWith(id + '/')) }
export function sortModules(modules: readonly ModuleRow[]): ModuleRow[] { return [...modules].sort((left, right) => left.id.localeCompare(right.id, 'zh-Hans-CN')) }

/** 治理模块：只有 requirements.yaml 声明过的模块进模块树、模块筛选与需求录入下拉（workbench.md「模块 ID 与模块目录」）。 */
export function governanceModules(modules: readonly ModuleRow[]): ModuleRow[] { return modules.filter(row => row.declared !== false) }

/** 层级模块下拉：父模块标注「（分组）」，子模块用全角空格缩进；可附带「新建模块」哨兵。 */
export function ModuleSelect({ modules, value, onChange, ariaLabel, emptyLabel, allowNew = false, newLabel = '＋ 新建模块…' }: {
  modules: readonly ModuleRow[]
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  emptyLabel?: string
  allowNew?: boolean
  newLabel?: string
}) {
  return <select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)}>
    {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
    {sortModules(modules).map(row => <option key={row.id} value={row.id}>{'　'.repeat(moduleDepth(row.id))}{moduleLeaf(row.id)}{isGroupModule(modules, row.id) ? '（分组）' : ''}</option>)}
    {allowNew && <option value="#new">{newLabel}</option>}
  </select>
}
