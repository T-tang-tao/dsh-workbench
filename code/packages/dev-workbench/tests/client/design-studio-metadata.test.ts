import { describe, expect, it } from 'vitest'
import { compareStudioScreens, studioEvidenceImage, studioPrototypeHref, studioReviewHtml, studioScreenStates } from '../../src/client/modules/designStudioMetadata.js'

describe('Design Studio metadata compatibility', () => {
  it('distinguishes added, removed and changed screens without treating state order as a change', () => {
    const screen = (screenId: string, route: string, reachableStates = ['empty', 'ready']) => ({ screenId, name: screenId, route, reachableStates })
    expect(compareStudioScreens(
      [screen('home', '/'), screen('profile', '/profile'), screen('old', '/old')],
      [screen('home', '/', ['ready', 'empty']), screen('profile', '/account'), screen('new', '/new')],
    ).map(entry => [entry.screenId, entry.kind])).toEqual([['profile', 'changed'], ['new', 'added'], ['old', 'removed']])
  })

  it('allows only a pinned raster screenshot, never SVG or mislabeled HTML', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ'
    const file = { encoding: 'base64', content: png, truncated: false }
    expect(studioEvidenceImage('image/png', file)).toBe('data:image/png;base64,' + png)
    expect(studioEvidenceImage('image/svg+xml', file)).toBeUndefined()
    expect(studioEvidenceImage('image/png', { ...file, content: 'PGh0bWw+' })).toBeUndefined()
    expect(studioEvidenceImage('image/png', { ...file, content: png + '!bad' })).toBeUndefined()
    expect(studioEvidenceImage('image/png', { ...file, truncated: true })).toBeUndefined()
  })

  it('rewrites only registered internal prototype links, preserving original file-relative routing', () => {
    const routes = new Map([['/index.html', 'page-1'], ['/account/page.html', 'page-2']])
    expect(studioPrototypeHref('../index.html', 'account/page.html', routes)).toBe('#page-1')
    expect(studioPrototypeHref('./page.html?draft=1', 'account/page.html', routes)).toBe('#page-2')
    expect(studioPrototypeHref('https://example.invalid/index.html', 'account/page.html', routes)).toBeUndefined()
    expect(studioPrototypeHref('//example.invalid/index.html', 'account/page.html', routes)).toBeUndefined()
    expect(studioPrototypeHref('javascript:void(0)', 'account/page.html', routes)).toBeUndefined()
    expect(studioPrototypeHref('/unknown.html', 'account/page.html', routes)).toBeUndefined()
  })

  it('exports a navigable review document with no external dependency or active markup', () => {
    const html = studioReviewHtml('Checkout <script>alert(1)</script>', [
      { name: 'Home', route: '/home', purpose: 'Start here', reachableStates: ['ready'], images: [{ label: '<img src=x>', dataUrl: 'https://example.invalid/track.png' }] },
    ])
    expect(html).toContain('href="#screen-1"')
    expect(html).toContain('id="screen-1"')
    expect(html).toContain('Start here')
    expect(html).toContain('default-src')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('https://example.invalid/')
  })

  it('reads authored states with Chinese labels and ignores comment examples', () => {
    const html = '<!-- <meta name="dsh-states" content="x,y"> --><meta name="dsh-states" content="default:有数据，empty:空列表，default:重复，bad state">'
    expect(studioScreenStates(html)).toEqual([{ name: 'default', label: '有数据' }, { name: 'empty', label: '空列表' }])
  })
  it('does not treat script text or content outside the head as state declarations', () => {
    expect(studioScreenStates('<head><script>const s = \'<meta name="dsh-states" content="x,y">\'</script></head><body><meta name="dsh-states" content="x,y"></body>')).toEqual([])
  })
})
