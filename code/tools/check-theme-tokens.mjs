#!/usr/bin/env node
/**
 * 主题令牌门禁：插件界面必须完全跟随 DSH 宿主主题。
 *
 * 三条拒绝条件（任一非零即 exit 1）：
 *   1. 出现 --dsh-* ：宿主从未定义过这个前缀，全部是悬空死令牌。
 *   2. 插件自有令牌（--sa-* / --twb-*）在 var() 里被引用，但同一文件里没有对应声明；
 *      插件令牌必须声明在宿主主题作用域内（--sa-* 在 .sa-hub/.sa-home 令牌块，--twb-* 在 .twb 系列块）。
 *   3. var(--dsw-*) 引用了宿主名单（tools/host-dsw-tokens.json）里不存在的名字，通常是把
 *      alias-state-success 写成 alias-state-success（真实名是 alias-state-success-primary）。
 *
 * 用法：
 *   node tools/check-theme-tokens.mjs               # 检查 code/ 下的插件源码
 *   node tools/check-theme-tokens.mjs --root <dir>  # 检查一份副本（自检门禁本身用）
 *   node tools/check-theme-tokens.mjs --refresh <asar>  # 从宿主 asar 重建令牌名单
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const toolsDir = dirname(fileURLToPath(import.meta.url))
const codeRoot = resolve(toolsDir, '..')
const whitelistPath = join(toolsDir, 'host-dsw-tokens.json')
const scannedExtensions = new Set(['.css', '.ts', '.tsx', '.js', '.mjs', '.json', '.html'])
const skippedDirectories = new Set(['node_modules', 'lib', 'dist', '.cache', '__pycache__', '.pytest_cache', '.git'])
const tokenBlockSelectors = {
  '--sa-': [/^\.sa-hub(?:[.:\s]|$)/, /^\.sa-home(?:[.:\s]|$)/],
  '--twb-': [/^\.twb(?:[.:\s-]|$)/],
}

const argv = process.argv.slice(2)
const readOption = name => {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

if (argv.includes('--refresh')) {
  const asar = readOption('--refresh')
  if (!asar || !existsSync(asar)) {
    console.error('--refresh 需要一个可读的 app.asar 路径')
    process.exit(2)
  }
  const text = readFileSync(asar).toString('latin1')
  const names = new Set()
  for (const match of text.matchAll(/--dsw-[a-z0-9-]+/g)) names.add(match[0])
  const version = text.match(/"version":"(\d+\.\d+\.\d+[^"]*)"/)
  const payload = {
    dshVersion: readOption('--version') ?? (version ? version[1] : 'unknown'),
    refreshedAt: new Date().toISOString().slice(0, 10),
    note: '宿主 asar 抽取的 --dsw-* 名单；升级 DSH 后执行 node tools/check-theme-tokens.mjs --refresh <app.asar> 重建。',
    count: names.size,
    tokens: [...names].sort(),
  }
  writeFileSync(whitelistPath, `${JSON.stringify(payload, null, 2)}\n`)
  console.log(`已重建 ${relative(process.cwd(), whitelistPath)}：${payload.count} 个宿主令牌（DSH ${payload.dshVersion}）`)
  process.exit(0)
}

const root = resolve(readOption('--root') ?? codeRoot)
const whitelist = JSON.parse(readFileSync(whitelistPath, 'utf8'))
const hostTokens = new Set(whitelist.tokens)
const problems = []
const counters = { dsh: 0, dangling: 0, host: 0 }

function collectFiles(directory) {
  const files = []
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    // 只读扫描：无权进入的缓存/隔离目录跳过即可，不能让门禁因环境权限崩溃。
    if (error && (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'ENOENT')) return files
    throw error
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name) || entry.name.startsWith('.')) continue
      files.push(...collectFiles(join(directory, entry.name)))
      continue
    }
    const extension = entry.name.slice(entry.name.lastIndexOf('.'))
    if (scannedExtensions.has(extension)) files.push(join(directory, entry.name))
  }
  return files
}

function lineAt(text, index) {
  let line = 1
  for (let cursor = 0; cursor < index; cursor++) if (text.charCodeAt(cursor) === 10) line++
  return line
}

/** 解析出「选择器 → 声明的自定义属性」，用于判断令牌声明是否落在宿主主题作用域内。 */
function declaredTokens(text) {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
  const declarations = []
  for (const block of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = block[1].trim().replace(/\s+/g, ' ')
    const bodyOffset = block.index + block[1].length + 1
    for (const declaration of block[2].matchAll(/(--[a-zA-Z][a-zA-Z0-9-]*)\s*:/g)) {
      declarations.push({ name: declaration[1], selector, line: lineAt(stripped, bodyOffset + declaration.index) })
    }
  }
  return declarations
}

function inAllowedScope(token, selector) {
  const prefix = Object.keys(tokenBlockSelectors).find(candidate => token.startsWith(candidate))
  if (!prefix) return false
  return selector
    .split(',')
    .some(part => tokenBlockSelectors[prefix].some(pattern => pattern.test(part.trim())))
}

const packagesDir = join(root, 'packages')
if (!existsSync(packagesDir)) {
  console.error(`找不到 ${packagesDir}，请用 --root 指定 code/ 目录`)
  process.exit(2)
}

for (const file of collectFiles(packagesDir)) {
  const text = readFileSync(file, 'utf8')
  const shown = relative(root, file)
  const isStyle = file.endsWith('.css')
  const declarations = isStyle ? declaredTokens(text) : []

  for (const match of text.matchAll(/--dsh-[a-zA-Z0-9-]*/g)) {
    // DSH 0.3.0-rc.4 sets the Windows caption geometry inline on documentElement; it is not a color token.
    if (isStyle && match[0] === '--dsh-windows-titlebar-height' && shown.replaceAll('\\', '/').endsWith('/src/client/styles.css')) continue
    counters.dsh++
    problems.push(`${shown}:${lineAt(text, match.index)} 出现宿主从未定义的 --dsh-* 令牌 ${match[0]}`)
  }

  for (const match of text.matchAll(/var\(\s*(--[a-zA-Z][a-zA-Z0-9-]*)/g)) {
    const token = match[1]
    if (token.startsWith('--dsw-')) {
      if (!hostTokens.has(token)) {
        counters.host++
        problems.push(`${shown}:${lineAt(text, match.index)} 宿主令牌不存在：${token}（见 tools/host-dsw-tokens.json，DSH ${whitelist.dshVersion}）`)
      }
      continue
    }
    if (!isStyle) continue
    const prefix = Object.keys(tokenBlockSelectors).find(candidate => token.startsWith(candidate))
    if (!prefix) continue
    const matches = declarations.filter(entry => entry.name === token)
    if (matches.length === 0) {
      counters.dangling++
      problems.push(`${shown}:${lineAt(text, match.index)} 悬空插件令牌：${token} 在本文件没有声明`)
      continue
    }
    if (!matches.some(entry => inAllowedScope(token, entry.selector))) {
      counters.dangling++
      problems.push(`${shown}:${lineAt(text, match.index)} 插件令牌 ${token} 未声明在宿主主题作用域内（应位于 ${tokenBlockSelectors[prefix].join(' / ')} 令牌块）`)
    }
  }
}

console.log(`宿主令牌名单：tools/host-dsw-tokens.json（DSH ${whitelist.dshVersion}，${whitelist.tokens.length} 个名字）`)
console.log(`--dsh-*: ${counters.dsh}`)
console.log(`悬空 --sa-*/--twb-*: ${counters.dangling}`)
console.log(`未定义宿主令牌: ${counters.host}`)
if (problems.length > 0) {
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  console.error(`主题令牌门禁未通过：${problems.length} 个问题`)
  process.exit(1)
}
