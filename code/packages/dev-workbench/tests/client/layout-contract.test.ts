import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')
const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({ selector: match[1].trim(), body: match[2] }))
const declarations = (selector: string, property: string): string[] => rules
  .filter(rule => rule.selector.split(',').some(part => part.trim() === selector))
  .flatMap(rule => [...rule.body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]+)`, 'g'))].map(match => match[1].trim()))
const workbench = readFileSync(new URL('../../src/client/Workbench.tsx', import.meta.url), 'utf8')
const requirements = readFileSync(new URL('../../src/client/modules/Requirements.tsx', import.meta.url), 'utf8')
const workCenter = readFileSync(new URL('../../src/client/WorkCenter.tsx', import.meta.url), 'utf8')

describe('fixed page frame contract', () => {
  it('defines the page frame tokens once', () => {
    for (const token of ['--twb-page-pad-x', '--twb-page-pad-y', '--twb-header-h', '--twb-nav-h', '--twb-section-h', '--twb-control-gap', '--twb-card-gap']) expect(css).toContain(`${token}:`)
    expect(declarations('.twb-header', 'height')).toEqual(['auto'])
    expect(declarations('.twb-header', 'min-height')).toEqual(['var(--twb-header-h)'])
    expect(declarations('.twb-primary-nav', 'height')).toEqual(['var(--twb-nav-h)'])
    expect(declarations('.twb-section-bar', 'height')).toEqual(['auto'])
    expect(declarations('.twb-section-bar', 'min-height')).toEqual(['var(--twb-section-h)'])
  })

  it('keeps the frame heights fixed inside split layouts', () => {
    // 定高分栏页面的 .twb-shell 是 flex column；页头/导航/页签必须禁止收缩，
    // 否则内容变长时三者会被压成 35px/29px（2026-11-23 实测缺陷）。
    expect(declarations('.twb-header', 'flex')).toEqual(['0 0 auto'])
    expect(declarations('.twb-primary-nav', 'flex')).toEqual(['0 0 auto'])
    expect(declarations('.twb-section-bar', 'flex')).toEqual(['0 0 auto'])
  })

  it('never wraps the navigation and scrolls tabs horizontally instead', () => {
    expect(declarations('.twb-nav-scroll', 'overflow-x')).toEqual(['auto'])
    expect(declarations('.twb-nav-scroll', 'overflow-y')).toEqual(['hidden'])
    for (const rule of rules.filter(rule => rule.selector === '.twb-nav-tabs')) expect(rule.body).not.toContain('flex-wrap: wrap')
  })

  it('hides closed overflow menus instead of letting display:flex defeat details', () => {
    expect(declarations('.twb-more:not([open]) > .twb-more-menu', 'display')).toEqual(['none'])
  })

  it('wraps work-entry card copy instead of inheriting the button nowrap', () => {
    // 入口卡是 button：`.twb button { white-space: nowrap }` 特异性高于裸类，文案会横向溢出并压到相邻卡。
    expect(declarations('.twb .twb-entry-card', 'white-space')).toEqual(['normal'])
    expect(declarations('.twb .twb-entry-card', 'min-height').at(-1)).toBe('96px')
  })

  it('drives action spacing from the shared control gap', () => {
    expect(declarations('.twb-object-actions', 'gap').at(-1)).toBe('var(--twb-control-gap)')
    expect(declarations('.twb-object-actions', 'margin-top').at(-1)).toBe('12px')
    expect(declarations('.twb .twb-empty-actions', 'gap').at(-1)).toBe('var(--twb-control-gap)')
    expect(css).toContain('--twb-card-gap: 20px')
  })

  it('keeps the document browser card scrollable when warnings follow the card', () => {
    // 2026-11-25 实测：资产提示 details 排在文档卡后，旧的 :not(:last-child) 把浏览卡改成 height:auto；
    // .twb-page 因 :has(.twb-doc-split) 是 overflow:hidden，页面与正文同时失去滚动，长文档无法阅读。
    expect(css).not.toContain('.twb-shell > .twb-card:not(:last-child)')
    expect(declarations('.twb-page:has(.twb-doc-split) .twb-shell > .twb-card:not(:has(.twb-doc-split))', 'flex').at(-1)).toBe('0 0 auto')
    expect(declarations('.twb-page:has(.twb-doc-split) .twb-shell > .twb-card', 'flex').at(-1)).toBe('1 1 auto')
    expect(declarations('.twb-doc-split > .twb-doc-body', 'overflow')).toContain('auto')
    expect(declarations('.twb-doc-split > .twb-doc-body', 'min-height')).toEqual(['0'])
  })

  it('renders both navigation rows through the fixed frame, not the legacy content nav', () => {
    expect(workbench).toContain('twb-primary-nav')
    expect(workbench).toContain('twb-section-bar')
    expect(workbench).not.toContain('twb-content-nav')
    expect(workbench).toContain('data-twb-primary-tab')
    expect(workbench).toContain('工作空间分区')
    expect(workbench).toContain('当前分区页面')
  })

  it('keeps the requirement row to a visible primary action plus an overflow menu', () => {
    const row = requirements.slice(requirements.indexOf('twb-object-actions'))
    const actions = row.slice(0, row.indexOf('</details></div>') + 1)
    // 可见动作：继续处理（组件）+ 评审/重新评审 + 更多；交给主控等低频动作收进菜单。
    expect(actions.indexOf('twb-more')).toBeGreaterThan(actions.indexOf('评审并启用'))
    expect(actions.indexOf('交给主控推进')).toBeGreaterThan(actions.indexOf('twb-more-menu'))
    expect(actions.indexOf('Agent 评审需求')).toBeGreaterThan(actions.indexOf('twb-more-menu'))
  })

  it('keeps work rows full-width and left aligned instead of inheriting the centered button base', () => {
    expect(declarations('.twb .twb-work-row', 'justify-content').at(-1)).toBe('space-between')
    expect(declarations('.twb .twb-work-row', 'white-space').at(-1)).toBe('normal')
    expect(declarations('.twb .twb-work-row', 'min-height').at(-1)).toBe('0')
    expect(declarations('.twb .twb-work-row', 'border').at(-1)).toBe('0')
    expect(declarations('.twb-work-row-wrap', 'border-bottom')).toEqual(['1px solid var(--twb-border)'])
    expect(declarations('.twb-work-list-card', 'overflow')).toEqual(['visible'])
    expect(declarations('.twb .twb-work-run-summary', 'justify-content').at(-1)).toBe('flex-start')
    expect(declarations('.twb .twb-work-artifact-summary', 'justify-content').at(-1)).toBe('flex-start')
  })

  it('puts the work list in the shared card and routes empty-state actions through Empty.action', () => {
    expect(workCenter).toContain('<Card')
    expect(workCenter).toContain('className="twb-work-list-card"')
    expect(workCenter).toContain('action={hasFilters')
    expect(workCenter).not.toContain('twb-work-center-intro')
  })

  it('resets the work search input instead of inheriting the global bordered input', () => {
    expect(declarations('.twb .twb-work-search input', 'border').at(-1)).toBe('0')
    expect(declarations('.twb .twb-work-search input', 'min-height').at(-1)).toBe('30px')
    expect(declarations('.twb .twb-work-search input', 'box-shadow').at(-1)).toBe('none')
    expect(declarations('.twb-work-search:focus-within', 'box-shadow').at(-1)).toContain('var(--twb-accent)')
    expect(declarations('.twb-work-list-toolbar', 'grid-template-columns').some(value => value.includes('minmax(220px, 420px)'))).toBe(true)
    expect(workCenter).toContain('className="twb-work-search-clear"')
    expect(workCenter).toContain('aria-label="清空搜索"')
    expect(declarations('.twb .twb-work-search-clear', 'border').at(-1)).toBe('0')
    expect(declarations('.twb-work-clear', 'justify-self')).toContain('start')
  })
})
