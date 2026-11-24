#!/usr/bin/env node
/**
 * 页面数据展示与跨页关系审计（只读）。
 *
 * 直接调用 Workbench 的 Python CLI 读取 asset/product-docs/automation/cockpit
 * 投影，核对每个页面会展示的计数、分母和跨页关系。它不写任何资产，也不启动
 * 测试；输出人读表与 JSON，供页面验收和报告引用。
 *
 * 用法（在 code/ 下）：
 *   node tools/audit-pages.mjs --workspace <资产工作区绝对路径> --project dsh-workbench \
 *     --python <python 可执行文件> [--json-out <路径>]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../', import.meta.url)))
const argv = process.argv.slice(2)
const arg = (name, fallback = '') => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}
const workspace = resolve(arg('workspace', ''))
const project = arg('project', 'dsh-workbench')
const python = arg('python', process.env.PYTHON || 'python')
const jsonOut = arg('json-out', '')

if (!workspace) {
  console.error('缺少 --workspace <资产工作区绝对路径>')
  process.exit(2)
}

const env = {
  ...process.env,
  PYTHONPATH: [join(root, 'packages/dev-workbench/runtime'), join(root, 'packages/dev-workbench/runtime/core')].join(process.platform === 'win32' ? ';' : ':'),
  PYTHONUTF8: '1',
}

function cli(operation) {
  const text = execFileSync(python, ['-m', 'dev_workbench.cli', operation, '--workspace', workspace, '--project', project, '--json'], {
    cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  return JSON.parse(text)
}

const checks = []
const fail = (scope, message) => checks.push({ scope, ok: false, message })
const pass = (scope, message) => checks.push({ scope, ok: true, message })
const equal = (scope, actual, expected, label) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass(scope, `${label}：${JSON.stringify(actual)}`)
  else fail(scope, `${label}：实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`)
}

const assets = cli('assets')
const productDocs = cli('product-docs')
const automation = cli('automation')
const cockpit = cli('cockpit')
const requirements = assets.requirements ?? []
const cases = assets.functionalCases ?? []
const defects = assets.defects ?? []
const feedback = assets.feedback ?? []
const proposals = assets.proposals ?? []
const modules = assets.modules ?? []
const summary = assets.summary ?? {}
const requirementById = new Map(requirements.map(row => [row.id, row]))

// 1. 需求台账本身：ID 唯一、active/draft 计数、验收标准计数。
const duplicateRequirements = requirements.map(row => row.id).filter((id, index, list) => list.indexOf(id) !== index)
equal('需求', duplicateRequirements, [], '重复需求 ID')
const activeRequirements = requirements.filter(row => row.status === 'active')
const draftRequirements = requirements.filter(row => row.status === 'draft')
const activeCriteria = activeRequirements.reduce((total, row) => total + (row.acceptanceCriteria?.length ?? 0), 0)
equal('需求', summary.requirements, activeRequirements.length, 'summary.requirements（基线需求）')
equal('需求', summary.acceptanceCriteria, activeCriteria, 'summary.acceptanceCriteria（基线验收标准）')

// 2. 模块矩阵：每模块总数 = 需求树计数，active/draft 分解必须自洽。
for (const moduleRow of modules) {
  const rows = requirements.filter(row => row.module === moduleRow.id)
  const active = rows.filter(row => row.status === 'active').length
  const draft = rows.filter(row => row.status !== 'active').length
  equal(`模块 ${moduleRow.id}`, moduleRow.requirementsTotal ?? moduleRow.requirements, rows.length, '需求总数')
  equal(`模块 ${moduleRow.id}`, moduleRow.requirements, active, '基线需求数')
  equal(`模块 ${moduleRow.id}`, moduleRow.draftRequirements ?? 0, draft, '草稿/非基线需求数')
  equal(`模块 ${moduleRow.id}`, moduleRow.functionalCases, cases.filter(row => row.module === moduleRow.id).length, '功能用例数')
}

// 3. 功能用例：需求引用必须存在且双向一致；孤儿用例必须在 warnings 里出现。
const orphanCases = []
for (const testCase of cases) {
  const linked = testCase.requirementIds ?? []
  if (linked.length === 0) orphanCases.push(testCase.caseId)
  for (const id of linked) {
    if (!requirementById.has(id)) fail('功能用例', `${testCase.caseId} 引用不存在的需求 ${id}`)
    else if (!(requirementById.get(id).caseIds ?? []).includes(testCase.caseId)) fail('功能用例', `${testCase.caseId} 未回写到需求 ${id} 的 caseIds`)
  }
}
for (const requirement of requirements) {
  for (const caseId of requirement.caseIds ?? []) {
    if (!cases.some(row => row.caseId === caseId)) fail('需求', `${requirement.id} 引用不存在的功能用例 ${caseId}`)
  }
}
equal('功能用例', summary.functionalCases, cases.length, 'summary.functionalCases')
equal('功能用例', summary.pendingReviews, cases.filter(row => !row.reviewed).length, 'summary.pendingReviews')
if (orphanCases.length > 0 && !(assets.warnings ?? []).some(message => message.includes('CASE_WITHOUT_REQUIREMENT'))) {
  fail('功能用例', `${orphanCases.length} 条未关联需求，但 assets.warnings 没有 CASE_WITHOUT_REQUIREMENT`)
}

// 4. 产品文档：unknownRequirements 只能指向 draft/非基线需求，不能指向 active。
const draftIds = new Set(draftRequirements.map(row => row.id))
for (const moduleRow of productDocs.modules ?? []) {
  for (const id of moduleRow.unknownRequirements ?? []) {
    if (!draftIds.has(id)) fail('产品文档', `${moduleRow.moduleId} 把非草稿需求 ${id} 标成未纳入基线`)
  }
  for (const id of moduleRow.uncoveredRequirements ?? []) {
    if (!requirementById.has(id)) fail('产品文档', `${moduleRow.moduleId} 覆盖了不存在的需求 ${id}`)
  }
}

// 5. 其它资产汇总：列表长度、状态计数必须与页面一致。
equal('缺陷', summary.defects, defects.length, 'summary.defects')
equal('缺陷', summary.openDefects, defects.filter(row => !['closed', '已关闭'].includes(String(row.status).toLowerCase())).length, 'summary.openDefects')
equal('问题', summary.openFeedback, feedback.filter(row => !['converted', 'closed'].includes(row.status)).length, 'summary.openFeedback')
equal('方案', summary.openProposals, proposals.filter(row => !['implemented', 'rejected'].includes(row.status)).length, 'summary.openProposals')
equal('自动化', summary.apiDefinitions, automation.apis?.length ?? 0, 'summary.apiDefinitions')
equal('自动化', summary.apiCases, automation.apiCases?.length ?? 0, 'summary.apiCases')
equal('自动化', summary.businessScenarios, automation.scenarios?.length ?? 0, 'summary.businessScenarios')

// 6. 跨页导航用到的 ID 必须都能在目标页数据里找到。
for (const defect of defects) {
  for (const id of defect.requirementIds ?? []) if (!requirementById.has(id)) fail('缺陷', `${defect.id} 关联不存在需求 ${id}`)
  for (const id of defect.caseIds ?? []) if (!cases.some(row => row.caseId === id)) fail('缺陷', `${defect.id} 关联不存在用例 ${id}`)
}
for (const proposal of proposals) {
  for (const id of proposal.linkedRequirementIds ?? []) if (!requirementById.has(id)) fail('方案', `${proposal.id} 关联不存在需求 ${id}`)
}
for (const item of feedback) {
  if (item.linkedRequirementId && !requirementById.has(item.linkedRequirementId)) fail('问题', `${item.id} 关联不存在需求 ${item.linkedRequirementId}`)
}

// 7. Cockpit 与项目页使用同一份 summary；project 行必须存在且计数一致。
const cockpitProject = (cockpit.projects ?? []).find(row => row.id === project)
if (!cockpitProject) fail('项目总览', `cockpit 没有项目 ${project}`)
else equal('项目总览', cockpitProject.summary.requirements, summary.requirements, '项目行基线需求数')

const failed = checks.filter(check => !check.ok)
const report = {
  workspace,
  project,
  generatedAt: new Date().toISOString(),
  pages: {
    requirements: { total: requirements.length, active: activeRequirements.length, draft: draftRequirements.length, modules: modules.length },
    functionalCases: { total: cases.length, pendingReviews: summary.pendingReviews, linked: cases.length - orphanCases.length, unlinked: orphanCases.length },
    productDocs: { modules: productDocs.modules?.length ?? 0, summary: productDocs.summary ?? null },
    defects: { total: defects.length, open: summary.openDefects },
    feedback: { total: feedback.length, open: summary.openFeedback },
    proposals: { total: proposals.length, open: summary.openProposals },
    automation: { apis: automation.apis?.length ?? 0, apiCases: automation.apiCases?.length ?? 0, scenarios: automation.scenarios?.length ?? 0 },
    modules,
  },
  checks,
  failures: failed,
}
if (jsonOut) {
  mkdirSync(dirname(resolve(jsonOut)), { recursive: true })
  writeFileSync(resolve(jsonOut), JSON.stringify(report, null, 2), 'utf8')
}

const row = (name, value) => `| ${name} | ${value} |`
console.log('页面数据展示与跨页关系审计')
console.log('')
console.log('| 页面 | 数据 |')
console.log('| --- | --- |')
console.log(row('需求', `总数 ${report.pages.requirements.total} · 基线 ${report.pages.requirements.active} · 草稿 ${report.pages.requirements.draft} · 模块 ${report.pages.requirements.modules}`))
console.log(row('功能用例', `总数 ${report.pages.functionalCases.total} · 待评审 ${report.pages.functionalCases.pendingReviews} · 已关联需求 ${report.pages.functionalCases.linked} · 未关联 ${report.pages.functionalCases.unlinked}`))
console.log(row('模块矩阵', modules.map(moduleRow => `${moduleRow.id}: ${moduleRow.requirementsTotal ?? moduleRow.requirements}/${moduleRow.requirements}/${moduleRow.draftRequirements ?? 0}`).join('；')))
console.log(row('产品文档', JSON.stringify(report.pages.productDocs.summary)))
console.log(row('缺陷 / 问题 / 方案', `${report.pages.defects.total}/${report.pages.defects.open} · ${report.pages.feedback.total}/${report.pages.feedback.open} · ${report.pages.proposals.total}/${report.pages.proposals.open}`))
console.log(row('自动化', `${report.pages.automation.apis} 接口 · ${report.pages.automation.apiCases} 单接口用例 · ${report.pages.automation.scenarios} 场景`))
console.log('')
if (failed.length) {
  console.error(`发现 ${failed.length} 个页面数据/关系问题：`)
  for (const check of failed) console.error(`- [${check.scope}] ${check.message}`)
  process.exit(1)
}
console.log(`全部 ${checks.length} 项页面数据/关系检查通过`)
