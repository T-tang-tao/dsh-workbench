import React from 'react'

/**
 * 轻量 Markdown 渲染：只覆盖产品文档与模块 README 实际会用到的写法，不引入新依赖。
 * 未知语法按普通段落输出，绝不吞掉原文。
 */
type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; language: string; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'paragraph'; text: string }

const BT = String.fromCharCode(96)
const FENCE = BT.repeat(3)
const heading = /^\s*(#{1,6})\s+(.*)$/
const unordered = /^\s*[-*+]\s+(.*)$/
const ordered = /^\s*\d+[.)]\s+(.*)$/
const quote = /^\s*>\s?(.*)$/
const rule = /^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/
const tableSeparator = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/

/** 表格单元格：去首尾竖线后按 | 切分；单元格内的 Markdown 仍交给 markdownInline。 */
function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

/** 表头 + 分隔行才算表格；否则交回段落，绝不吞原文。 */
function tableAt(lines: string[], index: number): { header: string[]; rows: string[][]; end: number } | undefined {
  const head = lines[index]
  const separator = lines[index + 1]
  if (!head || separator === undefined || !head.includes('|') || !tableSeparator.test(separator)) return undefined
  const header = tableCells(head)
  if (header.length < 2) return undefined
  const rows: string[][] = []
  let end = index + 1
  for (let cursor = index + 2; cursor < lines.length; cursor += 1) {
    const line = lines[cursor]
    if (!line.trim() || !line.includes('|')) break
    const cells = tableCells(line)
    while (cells.length < header.length) cells.push('')
    rows.push(cells.slice(0, header.length))
    end = cursor
  }
  return { header, rows, end }
}

/** 把正文切成块；frontmatter 已在服务端用于标题，这里直接跳过。 */
export function markdownBlocks(content: string): Block[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  let start = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
    if (end > 0) start = end + 1
  }
  const blocks: Block[] = []
  let paragraph: string[] = []
  const flush = (): void => {
    if (!paragraph.length) return
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') })
    paragraph = []
  }
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.trim()) { flush(); continue }
    const code = line.trim().startsWith(FENCE) ? line.trim().slice(3).trim() : undefined
    if (code !== undefined) {
      flush()
      const body: string[] = []
      index += 1
      while (index < lines.length && !lines[index].trim().startsWith(FENCE)) { body.push(lines[index]); index += 1 }
      blocks.push({ kind: 'code', language: code, text: body.join('\n') })
      continue
    }
    const table = tableAt(lines, index)
    if (table) { flush(); blocks.push({ kind: 'table', header: table.header, rows: table.rows }); index = table.end; continue }
    const header = heading.exec(line)
    if (header) { flush(); blocks.push({ kind: 'heading', level: header[1].length, text: header[2].trim() }); continue }
    if (rule.test(line)) { flush(); blocks.push({ kind: 'rule' }); continue }
    const quoted = quote.exec(line)
    if (quoted) { flush(); blocks.push({ kind: 'quote', text: quoted[1].trim() }); continue }
    const bullet = unordered.exec(line)
    if (bullet) {
      flush()
      const items: string[] = [bullet[1].trim()]
      while (index + 1 < lines.length) {
        const next = unordered.exec(lines[index + 1])
        if (!next) break
        items.push(next[1].trim()); index += 1
      }
      blocks.push({ kind: 'list', ordered: false, items })
      continue
    }
    const numbered = ordered.exec(line)
    if (numbered) {
      flush()
      const items: string[] = [numbered[1].trim()]
      while (index + 1 < lines.length) {
        const next = ordered.exec(lines[index + 1])
        if (!next) break
        items.push(next[1].trim()); index += 1
      }
      blocks.push({ kind: 'list', ordered: true, items })
      continue
    }
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}

const inlinePattern = new RegExp(`(${BT}[^${BT}]+${BT})|(\\*\\*[^*]+\\*\\*)|(\\[[^\\]]+\\]\\([^)\\s]+\\))`, 'g')

/** 行内 code / 粗体 / 链接；其余文本原样保留。 */
export function markdownInline(text: string, keyPrefix = 'i', inertLinks = false): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  let cursor = 0
  let index = 0
  for (const match of text.matchAll(inlinePattern)) {
    const at = match.index ?? 0
    if (at > cursor) nodes.push(text.slice(cursor, at))
    const token = match[0]
    const key = keyPrefix + '-' + index
    index += 1
    if (token.startsWith(BT)) nodes.push(<code key={key}>{token.slice(1, -1)}</code>)
    else if (token.startsWith('**')) nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else if (inertLinks) nodes.push(token)
    else {
      const label = token.slice(1, token.indexOf(']'))
      const href = token.slice(token.indexOf('(') + 1, -1)
      const external = /^https?:\/\//i.test(href)
      nodes.push(<a key={key} href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>{label}</a>)
    }
    cursor = at + token.length
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}

/** dedupeTitle：正文首个标题与页面已展示的标题相同时跳过，避免同一个标题出现两次。 */
export function Markdown({ content, dedupeTitle, inertLinks }: { content: string; dedupeTitle?: string; inertLinks?: boolean }): React.ReactElement {
  const inline = (text: string, key: string) => markdownInline(text, key, inertLinks)
  const blocks = markdownBlocks(content)
  if (dedupeTitle && blocks[0]?.kind === 'heading' && blocks[0].text === dedupeTitle) blocks.shift()
  return <div className="twb-markdown">{blocks.map((block, index) => {
    const key = 'b' + index
    if (block.kind === 'heading') {
      const level = Math.min(block.level + 2, 6)
      return React.createElement('h' + level, { key }, inline(block.text, key))
    }
    if (block.kind === 'code') return <pre key={key} data-language={block.language || undefined}><code>{block.text}</code></pre>
    if (block.kind === 'list') {
      const items = block.items.map((item, position) => <li key={key + '-' + position}>{inline(item, key + '-' + position)}</li>)
      return block.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>
    }
    if (block.kind === 'table') return <div className="twb-markdown-table" key={key}><table>
      <thead><tr>{block.header.map((cell, position) => <th key={key + '-h' + position}>{inline(cell, key + '-h' + position)}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, rowIndex) => <tr key={key + '-r' + rowIndex}>{row.map((cell, position) => <td key={key + '-r' + rowIndex + 'c' + position}>{inline(cell, key + '-r' + rowIndex + 'c' + position)}</td>)}</tr>)}</tbody>
    </table></div>
    if (block.kind === 'quote') return <blockquote key={key}>{inline(block.text, key)}</blockquote>
    if (block.kind === 'rule') return <hr key={key} />
    return <p key={key}>{block.text.split('\n').map((line, position) => <React.Fragment key={position}>{position ? <br /> : null}{inline(line, key + '-' + position)}</React.Fragment>)}</p>
  })}</div>
}
