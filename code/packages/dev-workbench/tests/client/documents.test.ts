import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown, markdownBlocks, markdownInline } from '../../src/client/markdown.js'
import { ProductDocs } from '../../src/client/modules/ProductDocs.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

const list = {
  projectId: 'demo',
  roots: ['docs', 'docs/功能模块/01-示例模块'],
  documents: [
    { path: 'docs/PROJECT.md', title: '项目说明', module: 'docs', bytes: 2048, mtime: 1 },
    { path: 'docs/功能模块/01-示例模块/README.md', title: '示例模块', module: '01-示例模块', bytes: 2048, mtime: 2 },
  ],
  errors: [],
  warnings: [],
}
const content = {
  path: 'docs/PROJECT.md',
  title: '项目说明',
  content: ['---', 'title: 项目说明', '---', '# 项目说明', '', '正文 **加粗** 与 `cmd` 与 [文档](docs/other.md)', '', '- 第一条', '- 第二条', '', '```yaml', 'project: demo', '```'].join('\n'),
  truncated: false,
  bytes: 2048,
  mtime: 1,
}

async function fixture() {
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    documents: () => ok(list),
    document: (_projectId: string, path: string) => ok({ ...content, path }),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.loadDocuments()
  const props = (): ModuleProps => ({ store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} })
  return { store, props }
}

describe('product document list recovery', () => {
  it('does not show an empty project when reading fails and clears only the document error on retry', async () => {
    const { store, props } = await fixture()
    const original = store.api.documents
    store.fail('another operation failed')
    Object.assign(store.api, { documents: () => Promise.reject(new Error('document runner exited')) })
    await store.loadDocuments(true)
    expect(store.getSnapshot().documentsError).toContain('document runner exited')
    const failed = props()
    const html = renderToStaticMarkup(React.createElement(ProductDocs, { ...failed, state: { ...failed.state, documents: undefined } }))
    expect(html).toContain('产品文档读取失败')
    expect(html).not.toContain('当前未找到产品文档')
    expect(html).not.toContain('按模板写第一份产品文档')
    Object.assign(store.api, { documents: original })
    await store.loadDocuments(true)
    expect(store.getSnapshot().documentsError).toBeUndefined()
    expect(store.getSnapshot().documents?.documents.length).toBeGreaterThan(0)
    expect(store.getSnapshot().error).toBe('another operation failed')
  })
})

describe('lightweight markdown rendering', () => {
  it('keeps headings, lists and fenced code without dropping the body', () => {
    const blocks = markdownBlocks(content.content)
    expect(blocks[0]).toMatchObject({ kind: 'heading', level: 1, text: '项目说明' })
    expect(blocks.some(block => block.kind === 'list' && block.items.length === 2)).toBe(true)
    expect(blocks.some(block => block.kind === 'code' && block.language === 'yaml' && block.text === 'project: demo')).toBe(true)
  })

  it('skips frontmatter so the title is not rendered twice', () => {
    const blocks = markdownBlocks('---\ntitle: 项目说明\n---\n正文')
    expect(blocks).toEqual([{ kind: 'paragraph', text: '正文' }])
  })

  it('keeps unknown syntax as a paragraph instead of swallowing it', () => {
    const blocks = markdownBlocks('[^1]: 脚注定义\n:::warning\n提示块\n:::')
    expect(blocks).toEqual([{ kind: 'paragraph', text: '[^1]: 脚注定义\n:::warning\n提示块\n:::' }])
  })

  it('renders pipe tables and keeps them out of paragraphs', () => {
    const blocks = markdownBlocks('| 需求 | 风险 |\n|---|---|\n| A-001 | high |\n| A-002 | low |')
    expect(blocks).toEqual([{ kind: 'table', header: ['需求', '风险'], rows: [['A-001', 'high'], ['A-002', 'low']] }])
    const html = renderToStaticMarkup(React.createElement(Markdown, { content: '| 需求 | 风险 |\n|---|---|\n| A-001 | **high** |' }))
    expect(html).toContain('<th>需求</th>')
    expect(html).toContain('<td><strong>high</strong></td>')
  })

  it('falls back to a paragraph when the separator row is missing or the table has one column', () => {
    expect(markdownBlocks('| a | b |\n| c | d |')[0]).toMatchObject({ kind: 'paragraph' })
    expect(markdownBlocks('| a |\n|---|')[0]).toMatchObject({ kind: 'paragraph' })
  })

  it('drops the repeated title heading when the page already shows it', () => {
    const html = renderToStaticMarkup(React.createElement(Markdown, { content: '# 项目说明\n\n正文', dedupeTitle: '项目说明' }))
    expect(html).not.toContain('项目说明')
    expect(html).toContain('正文')
    expect(renderToStaticMarkup(React.createElement(Markdown, { content: '# 项目说明\n\n正文' }))).toContain('项目说明')
  })

  it('renders inline code, bold and links, and opens external links in a new tab', () => {
    expect(renderToStaticMarkup(React.createElement('p', null, markdownInline('用 `cmd` 与 **加粗**')))).toBe('<p>用 <code>cmd</code> 与 <strong>加粗</strong></p>')
    const inner = renderToStaticMarkup(React.createElement('p', null, markdownInline('[官网](https://example.com)')))
    expect(inner).toContain('target="_blank"')
    const relative = renderToStaticMarkup(React.createElement('p', null, markdownInline('[文档](docs/other.md)')))
    expect(relative).not.toContain('target="_blank"')
  })

  it('downgrades markdown headings so the page keeps a single h1', () => {
    const html = renderToStaticMarkup(React.createElement(Markdown, { content: '# 一级\n## 二级' }))
    expect(html).toContain('<h3>一级</h3>')
    expect(html).toContain('<h4>二级</h4>')
    expect(html).not.toContain('<h1>')
  })
})

describe('product document page', () => {
  it('groups documents by module and announces the read scope', async () => {
    const { props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('产品文档')
    expect(html).toContain('aria-label="搜索文档"')
    expect(html).toContain('01-示例模块')
    expect(html).toContain('docs/PROJECT.md')
    expect(html).toContain('浏览项目产品文档与模块说明')
    expect(html).toContain('选择左侧文档开始阅读')
  })

  it('renders the selected document body and marks it current', async () => {
    const { store, props } = await fixture()
    await store.readDocument('docs/PROJECT.md')
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('项目说明')
    expect(html).toContain('<code>cmd</code>')
    expect(html).toContain('<code>project: demo</code>')
    expect(html).toContain('评估影响')
    expect(html).toContain('2 KiB')
  })

  it('states the read scope when no documents are readable', async () => {
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
      project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
      documents: () => ok({ projectId: 'demo', roots: ['docs'], documents: [], errors: [], warnings: ['项目内没有可读取的 Markdown 文档（docs/ 或模块 docs 目录）'] }),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    await store.loadDocuments()
    const html = renderToStaticMarkup(React.createElement(ProductDocs, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    expect(html).toContain('当前未找到产品文档')
    expect(html).toContain('没有可读取的 Markdown 文档')
  })
})
