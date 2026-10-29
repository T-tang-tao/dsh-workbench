import React, { useMemo, useState } from 'react'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { ModuleRow } from '../../shared/api.js'

interface TreeNode {
  id: string
  segment: string
  children: Map<string, TreeNode>
  module?: ModuleRow
}

function buildTree(modules: readonly ModuleRow[]): TreeNode {
  const root: TreeNode = { id: '', segment: '', children: new Map() }
  for (const module of modules) {
    const segments = module.id.split('/').filter(Boolean)
    let node = root
    let path = ''
    for (const segment of segments) {
      path = path ? path + '/' + segment : segment
      let child = node.children.get(segment)
      if (!child) { child = { id: path, segment, children: new Map() }; node.children.set(segment, child) }
      node = child
    }
    node.module = module
  }
  return root
}

function countRequirements(node: TreeNode, counts?: Readonly<Record<string, number>>): number {
  let total = node.module ? (counts?.[node.module.id] ?? node.module.requirements) : 0
  for (const child of node.children.values()) total += countRequirements(child, counts)
  return total
}

export function ModuleTree({ modules, selected, onSelect, counts }: { modules: readonly ModuleRow[]; selected: string; onSelect: (moduleId: string) => void; counts?: Readonly<Record<string, number>> }) {
  const tree = useMemo(() => buildTree(modules), [modules])
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) => setExpanded(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    if (!node.children.size) return null
    return <ul className="twb-tree" role={depth === 0 ? 'tree' : 'group'}>
      {[...node.children.values()].map(child => {
        const open = expanded.has(child.id)
        const hasKids = child.children.size > 0
        const active = selected === child.id
        return <li key={child.id} role="treeitem" aria-expanded={hasKids ? open : undefined} aria-selected={active}>
          <div className="twb-tree-row" style={{ paddingLeft: depth * 14 }}>
            <button className="twb-tree-toggle" aria-label={open ? '折叠' : '展开'} disabled={!hasKids} onClick={() => toggle(child.id)}>{hasKids ? <ChevronRight size={13} className={open ? 'twb-tree-caret-open' : ''} /> : <span className="twb-tree-spacer" />}</button>
            <button className="twb-tree-label" aria-current={active} onClick={() => onSelect(child.id)}>{open ? <FolderOpen size={13} /> : <Folder size={13} />}<span>{child.segment}</span><span className="twb-tree-count">{countRequirements(child, counts)}</span></button>
          </div>
          {hasKids && open && renderNode(child, depth + 1)}
        </li>
      })}
    </ul>
  }
  return <nav aria-label="功能模块树">{renderNode(tree, 0)}</nav>
}
