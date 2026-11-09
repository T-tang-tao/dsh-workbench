/** get_assets 的工具层摘要：完整 AssetView 只留在页面 Remote，
 *  模型侧只拿计数、模块规模、需求索引（编号/标题/模块/风险/状态，不含正文与验收标准）
 *  与截断后的诊断；超过 64KB 时整份落盘并在返回体里给 spill。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AssetView } from '../shared/api.ts'

/** 工具返回体的字节上限：超过就把完整 JSON 落盘，只回摘要。 */
export const ASSET_DIGEST_LIMIT_BYTES = 64 * 1024
/** 摘要里的模块上限：超出的模块只计数，防止摘要本身又变成大输出。 */
const MODULE_LIMIT = 200
/** 需求索引上限：只放编号/标题/模块/风险/状态，正文与验收标准不进摘要。 */
const REQUIREMENT_LIMIT = 300
const SAMPLE_LIMIT = 5

export interface AssetDigestSpill {
  path: string
  bytes: number
  truncated: true
}

export interface AssetDigest {
  projectId: string
  generatedAt: string
  totals: {
    requirements: number
    acceptance: number
    cases: number
    pendingReviews: number
    automation: number
    defects: number
    feedback: number
    proposals: number
  }
  modules: Array<{ id: string; name: string; requirements: number; cases: number; automation: number }>
  modulesTruncated?: true
  requirements: Array<{ id: string; title: string; module: string; risk: string; status: string }>
  requirementsTruncated?: true
  errors: { count: number; sample: string[] }
  warnings: { count: number; sample: string[] }
  productDocs?: { available: boolean } & NonNullable<AssetView['productDocs']>['summary']
  spill?: AssetDigestSpill
}

function sample(items: string[] | undefined, limit: number): string[] {
  return (items ?? []).slice(0, limit)
}

/** 摘要本身也要守住上限：模块过多时先按规模排序截断，返回体里标明 truncated。 */
function digestText(view: AssetView, digest: AssetDigest): string {
  let text = JSON.stringify(digest, null, 2)
  if (Buffer.byteLength(text, 'utf8') < ASSET_DIGEST_LIMIT_BYTES) return text
  const trimmed = {
    ...digest,
    modules: digest.modules.slice(0, 50),
    modulesTruncated: true as const,
    requirements: digest.requirements.slice(0, 50),
    requirementsTruncated: true as const,
  }
  text = JSON.stringify(trimmed, null, 2)
  return text
}

function digestOf(view: AssetView): AssetDigest {
  const summary = view.summary
  const modules = (view.modules ?? [])
    .map(module => ({
      id: module.id,
      name: module.name,
      requirements: module.requirements,
      cases: module.functionalCases,
      automation: module.automationCases,
    }))
    .sort((left, right) => right.requirements - left.requirements || left.id.localeCompare(right.id))
  const requirementIndex = (view.requirements ?? []).map(requirement => ({
    id: requirement.id,
    title: requirement.title,
    module: requirement.module,
    risk: requirement.risk,
    status: requirement.status,
  }))
  const digest: AssetDigest = {
    projectId: view.projectId,
    generatedAt: view.generatedAt,
    totals: {
      requirements: summary.requirements,
      acceptance: summary.acceptanceCriteria,
      cases: summary.functionalCases,
      pendingReviews: summary.pendingReviews ?? 0,
      automation: summary.automationCases,
      defects: summary.defects ?? summary.openDefects,
      feedback: summary.openFeedback ?? (view.feedback ?? []).length,
      proposals: summary.openProposals ?? (view.proposals ?? []).length,
    },
    modules: modules.slice(0, MODULE_LIMIT),
    requirements: requirementIndex.slice(0, REQUIREMENT_LIMIT),
    errors: { count: (view.errors ?? []).length, sample: sample(view.errors, SAMPLE_LIMIT) },
    warnings: { count: (view.warnings ?? []).length, sample: sample(view.warnings, SAMPLE_LIMIT) },
  }
  if (modules.length > MODULE_LIMIT) digest.modulesTruncated = true
  if (requirementIndex.length > REQUIREMENT_LIMIT) digest.requirementsTruncated = true
  const productDocs = view.productDocs
  if (productDocs) digest.productDocs = { available: productDocs.available, ...productDocs.summary }
  return digest
}

/** 文件名里只保留安全字符：projectId 来自工具入参，不允许影响落盘路径。 */
function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'project'
}

function spillFile(workspaceRoot: string, projectId: string, now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  return join(workspaceRoot, '.index', 'tmp', `get-assets-${safeSegment(projectId)}-${stamp}.json`)
}

/** 工具结果文本：摘要 JSON；完整快照超过 64KB 时先落盘再带上 spill 指针。 */
export function renderAssetDigest(view: AssetView, options: { workspaceRoot: string; now?: Date }): { text: string; spill?: AssetDigestSpill } {
  const digest = digestOf(view)
  const full = JSON.stringify(view)
  const bytes = Buffer.byteLength(full, 'utf8')
  let spill: AssetDigestSpill | undefined
  if (bytes > ASSET_DIGEST_LIMIT_BYTES && options.workspaceRoot.trim()) {
    const path = spillFile(options.workspaceRoot, view.projectId, options.now ?? new Date())
    mkdirSync(join(options.workspaceRoot, '.index', 'tmp'), { recursive: true })
    writeFileSync(path, full, 'utf8')
    spill = { path, bytes, truncated: true }
    digest.spill = spill
  }
  return { text: digestText(view, digest), spill }
}
