type StudioScreen = { screenId: string; name: string; route: string; reachableStates: readonly string[] }
export type StudioScreenChange = { screenId: string; name: string; kind: 'added' | 'removed' | 'changed' }

/** Compare registered screen structure, not the pixels or executable prototype. */
export function compareStudioScreens(previous: readonly StudioScreen[], current: readonly StudioScreen[]): StudioScreenChange[] {
  const before = new Map(previous.map(screen => [screen.screenId, screen]))
  const after = new Map(current.map(screen => [screen.screenId, screen]))
  const signature = (screen: StudioScreen) => JSON.stringify([screen.name, screen.route, [...new Set(screen.reachableStates)].sort()])
  const changes: StudioScreenChange[] = []
  for (const screen of current) {
    const earlier = before.get(screen.screenId)
    if (!earlier || signature(earlier) !== signature(screen)) {
      changes.push({ screenId: screen.screenId, name: screen.name, kind: earlier ? 'changed' : 'added' })
    }
  }
  for (const screen of previous) if (!after.has(screen.screenId)) {
    changes.push({ screenId: screen.screenId, name: screen.name, kind: 'removed' })
  }
  return changes
}

/** Only deliver verified local raster evidence to the image decoder. */
export function studioEvidenceImage(mediaType: string, file: { encoding: string; content: string; truncated: boolean }): string | undefined {
  const signature = mediaType === 'image/png' ? /^iVBORw0KGg[o-p]/ : mediaType === 'image/jpeg' ? /^\/9j\// : undefined
  if (!signature || file.encoding !== 'base64' || file.truncated || file.content.length > 4200000 ||
    !signature.test(file.content) || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.content) || file.content.length % 4 !== 0) return undefined
  return 'data:' + mediaType + ';base64,' + file.content
}

/** Prototype navigation stays among explicitly registered pages. */
export function studioPrototypeHref(raw: string, from: string, routes: ReadonlyMap<string, string>): string | undefined {
  const link = raw.trim()
  if (!link || /[:\\\u0000-\u001f\u007f]/.test(link) || link.startsWith('//')) return undefined
  const origin = 'https://workbench-prototype.invalid'
  try {
    const base = new URL('/' + from.replace(/^\/+/, ''), origin)
    const resolved = new URL(link, base)
    if (resolved.origin !== origin) return undefined
    const key = decodeURIComponent(resolved.pathname)
    const id = routes.get(key)
    return id && /^page-\d+$/.test(id) ? '#' + id : undefined
  } catch { return undefined }
}

type StudioPrototypePage = { path: string; name: string; source: string }

/** Rebuild passive markup; do not mount, clone or execute any source nodes. */
export function studioPrototypeHtml(dom: Document, title: string, pages: readonly StudioPrototypePage[], embedded = false): string {
  const routes = new Map(pages.map((page, index) => ['/' + page.path, 'page-' + (index + 1)]))
  const allowed = new Set('div main header footer section article aside nav h1 h2 h3 h4 h5 h6 p ol ul li dl dt dd span em strong b i small code pre blockquote figure figcaption hr br a details summary table thead tbody tfoot tr th td'.split(' '))
  const drop = new Set('script style iframe object embed link base meta template svg math noscript audio video source'.split(' '))
  const escape = (value: string) => value.replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
  const anchor = (fragment: string) => embedded ? 'about:srcdoc' + fragment : fragment
  let remaining = 40000
  const render = (node: Node, from: string, depth: number): string => {
    if (--remaining < 0 || depth > 80) throw new Error('原型页面结构过大。')
    if (node.nodeType === 3) return escape(node.textContent ?? '')
    if (node.nodeType !== 1) return ''
    const element = node as Element
    const tag = element.localName
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || drop.has(tag)) return ''
    const content = [...element.childNodes].map(child => render(child, from, depth + 1)).join('')
    const rawTarget = element.getAttribute('href') ?? element.getAttribute('data-href') ?? element.getAttribute('data-to')
    const href = rawTarget ? studioPrototypeHref(rawTarget, from, routes) : undefined
    if (href) return '<a href="' + anchor(href) + '">' + (content || escape(element.getAttribute('aria-label') || '转到页面')) + '</a>'
    if (tag === 'img') {
      const alt = escape(element.getAttribute('alt') ?? '')
      const parts = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(element.getAttribute('src') ?? '')
      const image = parts && studioEvidenceImage(parts[1], { encoding: 'base64', content: parts[2], truncated: false })
      return image ? '<img src="' + image + '" alt="' + alt + '">' : (alt ? '<span>' + alt + '</span>' : '')
    }
    if (tag === 'hr' || tag === 'br') return '<' + tag + '>'
    if (!allowed.has(tag) || tag === 'a') return content
    return '<' + tag + '>' + content + '</' + tag + '>'
  }
  const panels = pages.map((page, index) => {
    // Template content is inert even when it contains external resources or scripts.
    const source = dom.createElement('template')
    source.innerHTML = page.source
    return '<div class="prototype-page" id="page-' + (index + 1) + '"><h2>' + escape(page.name) +
      '</h2>' + [...source.content.childNodes].map(node => render(node, page.path, 0)).join('') + '</div>'
  }).join('')
  const menu = pages.map((page, index) => '<a href="' + anchor('#page-' + (index + 1)) + '">' + escape(page.name) + '</a>').join('')
  return "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<title>' + escape(title) + '</title><style>body{margin:0;font:1rem/1.5 system-ui;color:#1b2733;background:#f5f7fa}main,body>header{max-width:64rem;margin:auto;padding:1rem}header>nav{display:flex;flex-wrap:wrap;gap:.6rem}a{color:#165baf}img{max-width:100%}.prototype-page{border:1px solid #d4dae2;border-radius:12px;padding:1rem;background:#fff}.prototype-page:not(:first-child){display:none}main:has(.prototype-page:target)>.prototype-page:not(:target){display:none}main>.prototype-page:target{display:block}</style></head>' +
    '<body><header><h1>' + escape(title) + '</h1><p>交互预览仅保留项目内翻页和原生折叠控件；不执行脚本、不加载外部素材，样式不是设计验收依据。</p><nav aria-label="页面">' +
    menu + '</nav></header><main>' + panels + '</main></body></html>'
}

type ReviewScreen = {
  name: string; route: string; purpose: string; reachableStates: readonly string[]
  images: readonly { label: string; dataUrl: string }[]
}

export function studioReviewHtml(title: string, screens: readonly ReviewScreen[]): string {
  const escape = (value: string) => value.replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
  const links = screens.map((screen, index) => '<li><a href="#screen-' + (index + 1) + '">' + escape(screen.name) + '</a></li>').join('')
  const sections = screens.map((screen, index) => {
    const images = screen.images.map(image => {
      const parts = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(image.dataUrl)
      const source = parts ? studioEvidenceImage(parts[1], { encoding: 'base64', content: parts[2], truncated: false }) : undefined
      return source ? '<figure><img src="' + source + '" alt="' + escape(image.label) + '"><figcaption>' + escape(image.label) + '</figcaption></figure>' : ''
    }).join('')
    return '<section id="screen-' + (index + 1) + '"><h2>' + escape(screen.name) + '</h2><code>' + escape(screen.route) +
      '</code><p>' + escape(screen.purpose) + '</p><p>' + escape(screen.reachableStates.join('、')) + '</p>' +
      (images || '<p>没有可用截图。</p>') + '<p><a href="#top">返回目录</a></p></section>'
  }).join('')
  return "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<title>' + escape(title) + '</title><style>body{max-width:64rem;margin:2rem auto;padding:0 1rem;font:1rem/1.55 system-ui}section{border-top:1px solid #b7bdc2;padding:1rem 0}img{max-width:100%;height:auto}figure{margin:1rem 0}</style></head>' +
    '<body><main><h1 id="top">' + escape(title) + '</h1><p>确认版离线审阅：包含页面清单和截图，不执行原型脚本。</p><nav aria-label="页面目录"><ul>' +
    links + '</ul></nav>' + sections + '</main></body></html>'
}

/* Adapted from OrderG-X/dsh-design-studio lib/states.js at
 * 4a2c1c949c3d709fcbcf7e961f2c6d5eb27541de.
 * MIT License
 *
 * Copyright (c) 2026 OrderG-X
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
export function studioScreenStates(html: string): { name: string; label: string }[] {
  // Read text only. Do not construct a DOM from project HTML or load assets.
  const head = html.slice(0, 512 * 1024)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|title|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .split(/<\/head\s*>|<body\b/i, 1)[0]
  const meta = [...head.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .find(match => /\sname\s*=\s*(?:"dsh-states"|'dsh-states'|dsh-states(?=\s|\/?>))/i.test(match[0]))
  const content = meta?.[0].match(/\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
  const rows: { name: string; label: string }[] = []
  for (const part of (content?.[1] ?? content?.[2] ?? '').split(/[,，;；\n]+/)) {
    const m = /^\s*([A-Za-z0-9_-]{1,32})\s*(?:[:：=]\s*(.*?))?\s*$/.exec(part)
    if (!m || rows.some(item => item.name === m[1])) continue
    rows.push({ name: m[1], label: (m[2] ?? '').trim().slice(0, 24) || m[1] })
    if (rows.length >= 8) break
  }
  return rows.length >= 2 ? rows : []
}
