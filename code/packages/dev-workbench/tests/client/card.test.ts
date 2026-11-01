import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Card } from '../../src/client/ui.js'

const css = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')
/** 去掉注释后再拆规则，否则紧挨规则的说明文字会混进选择器。 */
const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
/** 把样式表拆成「选择器 / 声明」对，直接断言留白来源这类契约，避免只靠人眼比对视觉。 */
const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({ selector: match[1].trim(), body: match[2] }))
const declarations = (selector: string, property: string): string[] => rules
  .filter(rule => rule.selector.split(',').some(part => part.trim() === selector))
  .flatMap(rule => [...rule.body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]+)`, 'g'))].map(match => match[1].trim()))

describe('card contract', () => {
  it('renders one shape: a title row plus a padded body', () => {
    const html = renderToStaticMarkup(React.createElement(Card, { title: '风险与待处理', description: React.createElement('p', { className: 'twb-muted' }, '说明'), actions: React.createElement('button', null, '动作') }, React.createElement('p', null, '正文')))
    expect(html.startsWith('<section class="twb-card" aria-label="风险与待处理">')).toBe(true)
    expect(html).toContain('class="twb-section-head"')
    expect(html).toContain('class="twb-card-body"')
    expect(html).toContain('说明')
    expect(html).toContain('正文')
  })
  it('lets a full-bleed list own the card instead of nesting a padded body', () => {
    const html = renderToStaticMarkup(React.createElement(Card, { title: '项目状态', body: false }, React.createElement('div', { className: 'twb-table-scroll' }, '表格')))
    expect(html).toContain('class="twb-table-scroll"')
    expect(html).not.toContain('class="twb-card-body"')
  })
  it('draws cards, asset sections and overviews with the same skin', () => {
    const skin = rules.filter(rule => {
      const parts = rule.selector.split(',').map(part => part.trim())
      return ['.twb-card', '.twb-asset-section', '.twb-project-overview'].every(name => parts.includes(name))
    })
    expect(skin.length).toBe(1)
    expect(skin[0].body).toContain('background: var(--twb-panel)')
    expect(skin[0].body).toContain('border: 1px solid var(--twb-border)')
    expect(skin[0].body).toContain('border-radius: var(--twb-card-radius)')
  })
  it('drives card spacing from one set of tokens', () => {
    for (const name of ['--twb-card-pad-x', '--twb-card-pad-y', '--twb-card-gap', '--twb-card-radius']) expect(css).toContain(`${name}:`)
    // 页面带（标题行、工具条、说明行、日志、指标格）与卡片内距用同一组令牌，避免有的页 16px、有的页 20px。
    const padded = ['.twb-card-body', '.twb-section-head', '.twb-case-toolbar', '.twb-asset-filters', '.twb-pagination', '.twb-files-toolbar', '.twb-object-summary', '.twb-object > summary', '.twb-object-body', '.twb-history-row', '.twb-metrics', '.twb-empty', '.twb-environment-grid', '.twb-cockpit-agent-metrics', '.twb-metric', '.twb-panel-heading', '.twb-runtime-outcome', '.twb-runtime-metrics > div', '.twb-log-toolbar', '.twb-log', '.twb-log-foot', '.twb-design > summary', '.twb-review-toolbar', '.twb-artifact-verdict', '.twb-doc-body', '.twb-check-result', '.twb-asset-warnings', '.twb-run-body']
    for (const selector of padded) {
      const padding = declarations(selector, 'padding')
      expect(padding.length, selector).toBeGreaterThan(0)
      for (const value of padding) expect(value, selector).toContain('var(--twb-card-pad-')
    }
  })
  it('never re-zeroes the card header padding per page', () => {
    const zeroed = rules.filter(rule => /padding-left:\s*0/.test(rule.body) && /padding-right:\s*0/.test(rule.body))
    expect(zeroed.map(rule => rule.selector)).toEqual(['.twb-editor > .twb-editor-footer'])
  })
  it('gives loose card children the same inset so new pages cannot ship flush text', () => {
    const net = rules.filter(rule => rule.selector.includes(':where(p, ul, ol, dl, blockquote, details)'))
    expect(net.length).toBeGreaterThan(0)
    for (const rule of net) expect(rule.body).toContain('padding: var(--twb-card-pad-y) var(--twb-card-pad-x)')
  })
  it('makes the requirement tree column a card as well', () => {
    expect(declarations('.twb-tree-panel', 'border-radius')).toEqual(['var(--twb-card-radius)'])
    expect(declarations('.twb-tree-panel', 'border')).toContain('1px solid var(--twb-border)')
    expect(declarations('.twb-tree-panel', 'background')).toEqual(['var(--twb-panel)'])
  })
  it('never lets the document card header shrink onto the tree search box', () => {
    // 定高双栏卡里卡头默认 flex: 0 1 auto，会被均摊收缩到 38px；标题下那行说明溢出后正好压在目录搜索框上。
    expect(declarations('.twb-page:has(.twb-doc-split) .twb-shell > .twb-card > .twb-section-head', 'flex')).toEqual(['0 0 auto'])
  })
  it('never squeezes the collapsed module tree title into stacked characters', () => {
    // 折叠态左栏只有 44px：标题文字要么不渲染，要么压成竖排单字并与折叠按钮重叠。
    expect(declarations('.twb-module-tree-collapsed .twb-tree-panel', 'padding')).toEqual(['8px 0 0'])
    expect(declarations('.twb-module-tree-collapsed .twb-tree-panel', 'overflow')).toEqual(['hidden'])
    expect(declarations('.twb-module-tree-collapsed .twb-tree-title', 'justify-content')).toEqual(['center'])
    expect(declarations('.twb-module-tree-collapsed .twb-tree-title', 'width')).toEqual(['100%'])
    expect(declarations('.twb-tree-title > span', 'white-space')).toEqual(['nowrap'])
    // 44px 窄栏里标题文字必须隐藏（单列宽栏另有 @container min-width: 801px 之外的保留分支）。
    expect(declarations('.twb-module-tree-collapsed .twb-tree-title > span', 'display')).toEqual(['none'])
    // 折叠态内距必须写在左栏卡外观规则之后，否则 44px 栏被 10px 内距压成 22px 正文宽。
    expect(source.lastIndexOf('.twb-module-tree-collapsed .twb-tree-panel')).toBeGreaterThan(source.indexOf('.twb-tree-panel { background'))
  })
})
