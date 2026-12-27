import { build } from 'esbuild'
import ts from 'typescript'
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join, extname } from 'node:path'
import assert from 'node:assert/strict'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '../../packages/dev-workbench/src')
const out = join(here, '../../../tmp/scene-194/artifacts')
mkdirSync(out, { recursive: true })
const read = name => readFileSync(name, 'utf8')
const emit = (name, data) => writeFileSync(join(out, name), data)
const audit = []
function scan(file) {
  const text = read(join(root, file))
  const lines = index => text.slice(0, index).split('\n').length
  if (extname(file) === '.css') {
    for (const m of text.matchAll(/@(media|container)\s+([^{]+)/g)) {
      audit.push([file, lines(m.index), '断点', m[0].trim()])
    }
    return
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source)
      const attr = key => node.attributes.properties.find(p => p.name?.getText(source) === key)?.initializer?.getText(source)
      const role = attr('role')?.replace(/["']/g, '') ?? ''
      const title = attr('aria-label') ?? attr('aria-labelledby') ?? attr('title') ?? attr('placeholder') ?? ''
      const add = kind => audit.push([file, lines(node.getStart(source)), kind, [tag, role, title].filter(Boolean).join(' ')])
      if (/dialog|modal|drawer|popover|menu|overlay/i.test(tag + ' ' + role)) add('弹窗与浮层')
      if (/editor|textarea|form|composer|^input$|^select$/i.test(tag) || attr('contentEditable')) add('表单与编辑')
      if (/tablist|tabpanel|details|accordion|summary/i.test(tag + ' ' + role)) add('切换与展开')
      if (/empty|loading|error|alert|status|banner|notice|progress|skeleton/i.test(tag + ' ' + role)) add('状态')
    }
    if (ts.isCallExpression(node) && /^(?:(?:window\.)?(?:alert|confirm|prompt)|.*\.(?:showModal|matchMedia))$/.test(node.expression.getText(source))) {
      audit.push([file, lines(node.getStart(source)), '脚本交互', node.expression.getText(source)])
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}
for (const folder of ['client', 'superagent/client', 'scenarios/client']) {
  for (const file of readdirSync(join(root, folder), { recursive: true }).sort()) {
    if (/\.(tsx?|css)$/.test(file)) scan(folder + '/' + file.replaceAll('\\', '/'))
  }
}
const options = { bundle: true, write: false, logLevel: 'silent' }
const nav = await build({ ...options, entryPoints: [join(root,'client/navigation.ts')], platform: 'node',
  format: 'cjs', outfile: join(out,'navigation.cjs') })
const filename = join(out,'navigation.cjs')
emit('navigation.cjs', nav.outputFiles[0].contents)
const { domains } = createRequire(import.meta.url)(filename)
const pages = domains.flatMap(d => d.sections.map(item => ({ ...item, area: d.label })))
pages.push({ id: 'superagent', label: '独立主控看板', area: 'SuperAgent', description: '核对主控会话、步骤与执行会话。' })
const scenarios = JSON.parse(read(join(here,'pages.json')))
assert.deepEqual(Object.keys(scenarios).sort(), pages.map(p => p.id).sort(), 'Review every registered page')
for (const p of pages) {
  const row = scenarios[p.id]
  assert.ok(row.length === 3 && row.every(Boolean), p.id)
  ;[p.action, p.risk, p.check] = row
}
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const gallery = pages.map(p => {
  assert.match(p.id, /^[a-z0-9-]+$/)
  const shot = width => {
    const path = 'output/playwright/' + width + '-' + p.id + '.png'
    return `<a href="${path}"><img loading="lazy" src="${path}" alt="${escape(p.label)} ${width} px"></a>`
  }
  return `<section><h2>${escape(p.area)} / ${escape(p.label)}</h2><p>${escape(p.description)} ${escape(p.action)}</p>
    <p>风险 · ${escape(p.risk)}　检查 · ${escape(p.check)}</p><div>${shot(1366)}${shot(390)}</div></section>`
}).join('\n')
const result = await build({ ...options, entryPoints: [join(here,'fixture.jsx')], platform: 'browser', nodePaths: [join(root, '../node_modules')], jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, minify: false })
const styles = ['client/styles.css','superagent/client/styles.css'].map(f => read(join(root,f))).join('\n')
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: 'self' file:; form-action 'none'; frame-src 'self' file:">`
const boot = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' + policy
emit('screens.html', boot + `<title>工作台入口截图</title><style>
  body{font:15px/1.6 system-ui;margin:auto;padding:1rem;max-width:1320px;background:#f4f6fa;color:#192738}
  section{background:white;padding:1rem;margin:1rem 0;border-radius:12px}h2{margin:0}
  div{display:grid;grid-template-columns:1366fr 390fr;gap:1rem}a{min-width:0}img{width:100%;outline:1px solid #ccd5df}
  @media(max-width:650px){div{display:block}img{margin-top:1rem}}
  </style><h1>工作台 · 入口截图</h1><p>模拟数据 · 1366 与 390 像素 · 点击查看原图 · 需先运行截图脚本</p>
  <a href="index.html">打开交互原型</a>${gallery}</html>`)
emit('surface.html', boot + '<title>模拟数据 · 工作台界面</title><style>body{margin:0;font:14px system-ui}#surface{height:100vh}' +
  styles + '</style><div id="surface"></div><script>' + result.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script></html>')
emit('inventory.json', JSON.stringify({pages,audit}, null, 2))
emit('index.html', boot + read(join(here, 'review.html')).replace('/*INVENTORY*/', () =>
  JSON.stringify({ pages, audit }).replaceAll('<','\\u003c')))
console.log({ pages: pages.length, files: new Set(audit.map(row => row[0])).size,
  ...Object.fromEntries([...new Set(audit.map(row => row[2]))].map(key => [key, audit.filter(row => row[2] === key).length])) })
