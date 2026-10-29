import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FileText, RefreshCw } from 'lucide-react'
import { Markdown } from '../markdown.js'
import { Empty, Loading, type ModuleProps } from '../ui.js'

/** 产品文档：只读浏览项目 docs 目录与模块 README；标题取自文档自身，不改造原文。 */
export function ProductDocs({ store, state, onAgent }: ModuleProps) {
  const [query, setQuery] = useState('')
  const projectId = state.filters.projectId
  useEffect(() => { void store.loadDocuments() }, [store, projectId])
  const documents = state.documents?.documents || []
  const current = state.document
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return documents
    return documents.filter(item => item.path.toLowerCase().includes(keyword) || item.title.toLowerCase().includes(keyword) || item.module.toLowerCase().includes(keyword))
  }, [documents, query])
  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>()
    for (const item of filtered) { const key = item.module || 'docs'; const list = map.get(key) || []; list.push(item); map.set(key, list) }
    return [...map.entries()].sort((left, right) => left[0].localeCompare(right[0], 'zh-CN'))
  }, [filtered])
  const open = (path: string): void => { void store.readDocument(path) }
  return <section className="twb-card"><div className="twb-section-head"><div><h2><FileText size={18} />产品文档</h2><p className="twb-muted">只读浏览 docs/ 与各模块 docs 目录；文档标题来自 frontmatter 或首个一级标题。</p></div><div className="twb-flags"><button disabled={state.loading.includes('documents')} onClick={() => { void store.loadDocuments(true) }}><RefreshCw size={14} />刷新文档</button><button disabled={!documents.length} onClick={() => onAgent({ objective: '梳理项目产品文档与模块 README，指出与当前需求台账不一致或缺失的部分', sources: documents.slice(0, 30).map(item => item.path), expected: ['读取真实文档内容，按模块列出结构、术语与既有约束', '对照需求台账与功能用例，指出文档缺口、过期表述与冲突', '给出补充或修订建议；未经确认不要修改文档'] })}><Bot size={15} />交给 Agent 梳理文档</button></div></div>
    {!state.documents && state.loading.includes('documents') ? <Loading label="正在读取项目文档…" /> : !documents.length ? <Empty title="没有读到项目文档"><p>产品文档读取项目 docs/ 与模块 docs 目录下的 Markdown；{state.documents?.warnings.join('；')}</p></Empty> : <div className="twb-doc-layout">
      <aside className="twb-doc-tree"><label className="twb-search"><input aria-label="搜索文档" value={query} placeholder="搜索标题或路径" onChange={event => setQuery(event.target.value)} /></label>
        {groups.map(([module, items]) => <div className="twb-doc-group" key={module}><h3>{module}</h3><ul>{items.map(item => <li key={item.path}><button className={current?.path === item.path ? 'twb-doc-item twb-doc-item-active' : 'twb-doc-item'} aria-current={current?.path === item.path ? 'true' : undefined} onClick={() => open(item.path)}><span>{item.title}</span><small>{item.path}</small></button></li>)}</ul></div>)}
        {!filtered.length && <p className="twb-muted">没有匹配的文档。</p>}
        {!!state.documents?.errors.length && <details className="twb-asset-warnings"><summary>文档读取提示 ({state.documents.errors.length})</summary>{state.documents.errors.map((message, index) => <p key={index}>{message}</p>)}</details>}
      </aside>
      <article className="twb-doc-body">{!current ? <Empty title="选择左侧文档开始阅读"><p>文档内容按原样渲染，不做改写；截断的文档会明确标注。</p></Empty> : state.loading.includes('document') && !current.content ? <Loading label="正在读取文档…" /> : <><header className="twb-doc-head"><h3>{current.title}</h3><p className="twb-muted"><code>{current.path}</code> · {Math.max(1, Math.round(current.bytes / 1024))} KiB</p>{current.truncated && <p className="twb-muted">文档超过 512 KiB，仅显示前半部分。</p>}<div className="twb-inline-actions"><button className="twb-link" onClick={() => onAgent({ objective: `基于文档 ${current.path} 评估对现有需求与用例的影响`, sources: [current.path], expected: ['读取该文档全文，提炼约束、术语与验收要点', '对照需求台账与功能用例，指出受影响的条目', '给出可执行建议；未经确认不修改文档与需求'] })}><Bot size={13} />评估影响</button><button className="twb-link" onClick={() => store.closeDocument()}>关闭</button></div></header><Markdown content={current.content} dedupeTitle={current.title} /></>}</article>
    </div>}
    {!state.documents && !state.loading.includes('documents') && <p className="twb-muted">尚未读取项目文档。</p>}
    {state.documents?.roots.length ? <p className="twb-muted twb-source">读取范围 · {state.documents.roots.join('、')}</p> : null}
  </section>
}
