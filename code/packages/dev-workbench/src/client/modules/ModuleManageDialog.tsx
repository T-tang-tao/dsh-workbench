import React, { useMemo, useState } from 'react'
import { FolderPlus, X } from 'lucide-react'
import type { ModuleRow } from '../../shared/api.js'
import { moduleManageTask } from '../requirementTasks.js'
import { ModuleSelect, sortModules } from './ModuleSelect.js'
import { Field, dialogKeys, useDialogFocus, type ModuleProps } from '../ui.js'

/** 模块管理。 */
export function ModuleManageDialog({ modules, requirements, onAgent, onClose }: {
  modules: readonly ModuleRow[]
  requirements: readonly { id: string }[]
  onAgent: ModuleProps['onAgent']
  onClose: () => void
}) {
  const [action, setAction] = useState<'add-submodule' | 'rename' | 'reorder'>('add-submodule')
  const element = useDialogFocus<HTMLDivElement>()
  const [parentId, setParentId] = useState('')
  const [name, setName] = useState('')
  const [moduleId, setModuleId] = useState('')
  const [renameTo, setRenameTo] = useState('')
  const [orderText, setOrderText] = useState(() => sortModules(modules).map(row => row.id).join('\n'))
  const sorted = useMemo(() => sortModules(modules), [modules])
  const moduleOptions = useMemo(() => sorted.map(row => row.id), [sorted])
  const newId = [parentId, name.trim()].filter(Boolean).join('/')
  const parsedOrder = orderText.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const orderValid = parsedOrder.length === modules.length && new Set(parsedOrder).size === modules.length && parsedOrder.every(id => modules.some(row => row.id === id))
  const moduleNameProblem = (value: string): string => {
    const trimmed = value.trim()
    if (trimmed.length < 2) return '模块名至少 2 个字。'
    if (trimmed.length > 40) return '模块名最多 40 个字。'
    if (trimmed.includes('/') || trimmed.includes('\\')) return '模块名不能包含路径分隔符。'
    if (trimmed.includes('..')) return '模块名不能包含 ..。'
    if (trimmed.startsWith('.')) return '模块名不能以点开头。'
    return ''
  }
  const moduleExists = (value: string): boolean => {
    const target = value.trim()
    if (!target) return false
    return modules.some(row => (row.name || '').trim() === target || row.id.split('/').filter(Boolean).pop() === target)
  }
  const addProblem = action === 'add-submodule' && moduleExists(name) ? '已存在同名模块，请换一个名称。' : moduleNameProblem(name)
  const nameProblem = addProblem
  const renameProblem = moduleNameProblem(renameTo)
  const ready = action === 'add-submodule' ? !nameProblem : action === 'rename' ? !!moduleId && !renameProblem : orderValid
  const submit = () => {
    if (!ready) return
    const task = action === 'add-submodule'
      ? moduleManageTask({ action, parentId: parentId || undefined, name: name.trim(), moduleOptions, existingRequirementIds: requirements.map(row => row.id) })
      : action === 'rename'
      ? moduleManageTask({ action, moduleId, name: renameTo.trim(), moduleOptions, existingRequirementIds: requirements.map(row => row.id) })
      : moduleManageTask({ action, name: '', order: parsedOrder, moduleOptions, existingRequirementIds: requirements.map(row => row.id) })
    onAgent(task)
    onClose()
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="模块管理" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><FolderPlus size={18} />模块管理</h2><p>维护模块名称、归属与显示顺序。</p></div><button aria-label="关闭模块管理" onClick={onClose}><X size={17} /></button></div>
      <div className="twb-req-fields">
        <Field title="操作"><select aria-label="模块维护操作" value={action} onChange={event => setAction(event.target.value as 'add-submodule' | 'rename' | 'reorder')}><option value="add-submodule">新增子模块</option><option value="rename">重命名模块</option><option value="reorder">调整模块顺序</option></select></Field>
        {action === 'add-submodule' ? <>
          <Field title="父模块（可选）"><ModuleSelect modules={modules} value={parentId} onChange={setParentId} ariaLabel="父模块" emptyLabel="根模块（顶级）" /></Field>
          <Field title="子模块名称"><input aria-label="子模块名称" aria-invalid={!!nameProblem} value={name} placeholder="中文业务名，例如：结算对账" onChange={event => setName(event.target.value)} />{!!nameProblem && <small className="twb-muted" role="status">{nameProblem}</small>}</Field>
          <p className="twb-muted">新模块标识：<code>{newId || '（待填写）'}</code>。Agent 将创建模块目录和说明；父模块可以只做分组。</p>
        </> : action === 'rename' ? <>
          <Field title="要重命名的模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="要重命名的模块" emptyLabel="请选择模块" /></Field>
          <Field title="新名称"><input aria-label="模块新名称" aria-invalid={!!renameProblem} value={renameTo} placeholder="中文业务名，例如：需求与方案" onChange={event => setRenameTo(event.target.value)} />{!!renameProblem && <small className="twb-muted" role="status">{renameProblem}</small>}</Field>
          <p className="twb-muted">会同步需求归属；需求编号与已启用需求的正文不变。</p>
        </> : <>
          <Field title="模块顺序（每行一个，按显示顺序）"><textarea aria-label="模块顺序" rows={8} value={orderText} onChange={event => setOrderText(event.target.value)} /></Field>
          <p className={orderValid ? 'twb-muted' : 'twb-tone-amber'}>需要覆盖当前全部 {modules.length} 个模块且不能重复；当前解析 {parsedOrder.length} 行。</p>
          <p className="twb-muted">只调整显示顺序，不改需求内容。</p>
        </>}
      </div>
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!ready} onClick={submit}>交给需求 Agent</button></div>
    </div>
  </div>
}
