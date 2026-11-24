import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Hint } from '../../src/client/ui.js'

describe('hint contract', () => {
  it('hides the explanation behind a focusable ? trigger', () => {
    const html = renderToStaticMarkup(React.createElement(Hint, { text: '页面说明' }))
    expect(html).toContain('class="twb-help"')
    expect(html).toContain('<button type="button" class="twb-help-trigger"')
    expect(html).toContain('aria-label="说明：页面说明"')
    // 默认收起：点击才钉住，悬停与键盘聚焦由 CSS 展开。
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('role="tooltip"')
    // 说明文本始终在 DOM 里：读屏可读，静态标记也能断言。
    expect(html).toContain('>页面说明<')
    expect(html).not.toContain('data-open')
  })

  it('renders nothing when there is no explanation to show', () => {
    // 只有 `?` 没有内容比不放图标更让人困惑：空文案不渲染触发器。
    expect(renderToStaticMarkup(React.createElement(Hint, { text: '' }))).toBe('')
    expect(renderToStaticMarkup(React.createElement(Hint, { text: '   ' }))).toBe('')
  })

  it('shows the tooltip on hover or focus and lets cards overflow', () => {
    const css = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')
    expect(css).toContain('.twb-help:hover > .twb-help-pop')
    expect(css).toContain('.twb-help:focus-within > .twb-help-pop')
    expect(css).toContain('.twb-help-pop[data-open="true"] { display: block; }')
    // 卡片默认 overflow:hidden；带说明提示的卡片要放开，否则气泡被裁在卡片外。
    expect(css).toContain('.twb-card:has(.twb-help)')
    expect(css).toContain('.twb-project-overview:has(.twb-help)')
  })
})
