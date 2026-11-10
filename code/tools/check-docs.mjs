import { readdir, readFile, stat } from 'node:fs/promises'
import { resolve, relative, extname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 文档预算与归档检查（对应 AGENTS.md「六、文档预算与归档」）。
 *
 * 守护三件事：
 * 1. 位置：根目录不设 docs/；不在 workspace/ 放临时目录与模板副本，code/docs 顶层不留一次性计划；
 * 2. 体量：docs 总量与单文件不得超过预算，超了先归档再改；
 * 3. 结构：模块需求正文与产品文档成对存在，避免只有一半。
 *
 * 只做只读检查；不修改任何文件。
 */

const codeRoot = fileURLToPath(new URL('../', import.meta.url))
const repo = resolve(codeRoot, '..')

const SKIP = new Set(['node_modules', '.git', '__pycache__', '.pytest_cache', '.venv', 'lib', 'dist', 'tmp', 'artifacts', 'output'])
const errors = []
const warnings = []

// ---- 仓库文档边界与文档地图链接 ----
if (await exists(resolve(repo, 'docs'))) {
  errors.push('仓库根目录 docs/ 已废弃：工程文档统一放 code/docs/，项目资产文档放 workspace/docs/')
}
const docMap = resolve(codeRoot, 'docs/README.md')
if (!(await exists(docMap))) {
  errors.push('缺少唯一文档地图 code/docs/README.md')
} else {
  const content = await readFile(docMap, 'utf8')
  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g
  for (const match of content.matchAll(linkPattern)) {
    const target = match[1].trim().split(/\s+['\"]/)[0]
    if (!target || /^(?:https?:|mailto:|#)/i.test(target)) continue
    const pathname = decodeURIComponent(target.split('#')[0])
    if (!pathname) continue
    if (!(await exists(resolve(codeRoot, 'docs', pathname)))) {
      errors.push(`文档地图链接失效：${target}`)
    }
  }
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function* walk(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else yield full
  }
}

// 行数按内容行计：文件末尾的换行不额外算一行。否则每个以换行结尾的文件都白付 1 行预算，
// 与编辑器行号、`wc -l` 的口径也对不上（8 个文件就凭空多出 8 行）。
const lineCount = async file => {
  const text = await readFile(file, 'utf8')
  if (!text) return 0
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
}

const FORBIDDEN_DIRS = [
  ['workspace/tmp', '临时报告不进资产工作区，放 reports/ 或删掉'],
  ['workspace/.doc-templates-reference', '模板副本已废弃：模板在 code/packages/dev-workbench/templates 与 workspace/docs/产品文档模板.md'],
  ['code/docs/superpowers/plans', '一次性计划落地即归档到 code/docs/archive/plans/'],
]
for (const [dir, reason] of FORBIDDEN_DIRS) {
  if (await exists(resolve(repo, dir))) errors.push(`禁止目录 ${dir}：${reason}`)
}

// ---- 体量预算 ----
// 两层预算分工不同，不要混成一条线：
// · 单文件上限是硬约束——它的语义是「这一份文档要能一次读完」，超了就是结构该拆。
// · 总量是趋势指标——它防的是「整体在无感膨胀」，不是内容质量；越过它该做的是归档或合并，
//   而不是删规则。
// 旧版把总量也当成硬上限，且设成 2400：这个数连三份模块规格各自允许的上限都放不下
// （3 × 820 = 2460），所以三份规格都写满时必然撞线，加三行规则就得先删三行，压力会落在
// 正在改的那个文件上，而不是最没价值的内容上。
// 现在按当前实测基线取约 +10% 告警、+25% 拦截（取整到百位，故 code/docs 的 2600 实际是
// +8.6%、3000 是 +25.3%）。
// 注意拦截线（3000）仍低于 code/docs 全部单文件上限之和（3330），这是刻意的：总量拦的是
// 「整体规模」，不是「某个文件是否超标」；所有文件都贴着各自上限写，本身就说明该归档或
// 合并了。它不再造成「必然撞线」，只会在文档真的集体变胖时才响。
const TOTAL_BUDGETS = [
  { dir: 'code/docs', warn: 2600, fail: 3000 },
  { dir: 'workspace/docs', warn: 5800, fail: 6600 },
]
const FILE_BUDGETS = [
  { dir: 'code/docs/modules', match: file => file.endsWith('.md'), max: 820, kind: '模块规格' },
  { dir: 'code/docs', match: file => basename(file) === 'implementation-progress.md', max: 160, kind: '实施记录索引' },
  { dir: 'code/docs', match: file => basename(file) === 'data-model.md', max: 450, kind: '数据模型' },
  { dir: 'code/docs', match: file => basename(file) === 'prompt-contract.md', max: 120, kind: '提示词契约' },
  { dir: 'code/docs', match: file => basename(file) === 'README.md', max: 80, kind: '文档地图' },
  { dir: 'code/docs', match: file => basename(file) === 'architecture.md', max: 60, kind: '架构总览' },
  { dir: 'workspace/docs/功能模块', match: file => file.endsWith('/README.md'), max: 420, kind: '模块需求正文' },
  { dir: 'workspace/docs/功能模块', match: file => file.endsWith('/产品文档.md'), max: 340, kind: '模块产品文档' },
]

// 总量预算只统计「活文档」：code/docs/archive 是归档池，不参与总量预算
// （单文件预算仍对归档文件生效）。否则任何归档都会把总量顶破，逼人删规则。
const TOTAL_SKIP = ['code/docs/archive/', 'workspace/docs/archive/']
const isArchived = file => {
  const rel = relative(repo, file).replaceAll('\\', '/')
  return TOTAL_SKIP.some(prefix => rel.startsWith(prefix))
}

const totals = new Map(TOTAL_BUDGETS.map(({ dir }) => [dir, { files: 0, lines: 0 }]))
for (const { dir } of TOTAL_BUDGETS) {
  for await (const file of walk(resolve(repo, dir))) {
    if (extname(file) !== '.md') continue
    if (isArchived(file)) continue
    const bucket = totals.get(dir)
    bucket.files += 1
    bucket.lines += await lineCount(file)
  }
}

for (const { dir, warn, fail } of TOTAL_BUDGETS) {
  const { files, lines } = totals.get(dir)
  if (lines > fail) {
    errors.push(`${dir} 共 ${lines} 行 / ${files} 个文件，越过结构膨胀拦截线 ${fail} 行：先归档历史流水或合并重复段落，不要为达标删规则`)
  } else if (lines > warn) {
    warnings.push(`${dir} 共 ${lines} 行 / ${files} 个文件，越过告警线 ${warn} 行（拦截线 ${fail}）：新增内容前先确认没有与新段落重复的旧表述`)
  }
}

for (const rule of FILE_BUDGETS) {
  const root = resolve(repo, rule.dir)
  for await (const file of walk(root)) {
    if (!rule.match(file.replaceAll('\\', '/'))) continue
    const lines = await lineCount(file)
    if (lines > rule.max) errors.push(`${relative(repo, file)} 共 ${lines} 行，${rule.kind}上限 ${rule.max} 行`)
  }
}

// ---- 文档规则的公共口径：两处活文档都查，archive/ 一律豁免 ----
// 规则出处：code/docs/README.md 末尾「引用代码只写到文件 + 符号」与 workspace/AGENTS.md 第 12 条。
// code/docs 与 workspace/docs 是同一条规矩的两头；archive/ 是历史归档，按当时的写法保留，
// 所以 isArchived() 的路径前缀同时登记两处，将来谁建了 workspace/docs/archive/ 自动生效。
const DOC_ROOTS = ['code/docs', 'workspace/docs']
const CODE_EXTENSIONS = 'py|ts|tsx|mjs|js|json|yaml|yml'
const LINE_POINTER = new RegExp(`[\\w./-]+\\.(?:${CODE_EXTENSIONS}):\\d+`, 'g')
for (const root of DOC_ROOTS) {
  for await (const file of walk(resolve(repo, root))) {
    if (extname(file) !== '.md' || isArchived(file)) continue
    const shown = relative(repo, file).replaceAll('\\', '/')
    const text = await readFile(file, 'utf8')
    text.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(LINE_POINTER)) {
        errors.push(`文档引用带行号：${shown}:${index + 1} 命中「${match[0]}」——引用代码只写文件 + 符号，行号会腐烂`)
      }
    })
    if (text.length > 0 && !text.endsWith('\n')) {
      errors.push(`文件末尾缺少换行：${shown}——文本文件统一以换行结尾，否则下次规范化会带出一整行 diff`)
    }
  }
}

// ---- 一次性计划不允许留在 code/docs 顶层 ----
if (await exists(resolve(repo, 'code/docs'))) {
  for (const entry of await readdir(resolve(repo, 'code/docs'), { withFileTypes: true })) {
    if (entry.isFile() && /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(entry.name)) {
      errors.push(`code/docs/${entry.name}：日期型计划文档请归档到 code/docs/archive/plans/`)
    }
  }
}

// ---- 报告目录只收人读报告 ----
if (await exists(resolve(repo, 'workspace/reports'))) {
  for (const entry of await readdir(resolve(repo, 'workspace/reports'), { withFileTypes: true })) {
    const name = entry.name
    if (entry.isDirectory()) continue
    const tracked = name.endsWith('.md') || name === 'latest.json'
    if (!tracked) warnings.push(`workspace/reports/${name}：非人读报告，应留在本机（.gitignore 已覆盖）`)
  }
}

// ---- 模块结构成对 ----
if (await exists(resolve(repo, 'workspace/docs/功能模块'))) {
  for (const entry of await readdir(resolve(repo, 'workspace/docs/功能模块'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = `workspace/docs/功能模块/${entry.name}`
    const hasReadme = await exists(resolve(repo, dir, 'README.md'))
    const hasDoc = await exists(resolve(repo, dir, '产品文档.md'))
    if (hasReadme !== hasDoc) errors.push(`${dir}：模块需求正文与产品文档必须成对存在`)
  }
}

const summary = [...totals.entries()].map(([dir, v]) => `${dir} ${v.files} 文件/${v.lines} 行`).join('，')
console.log(`docs（活文档，不含 archive）: ${summary}；${errors.length} errors，${warnings.length} warnings`)
warnings.forEach(value => console.warn(`warn ${value}`))
errors.forEach(value => console.error(`error ${value}`))
process.exitCode = errors.length ? 1 : 0
