import assert from 'node:assert/strict'
import { TYPERT } from '../packages/dev-workbench/lib/typert.host.js'
import { requirementVersionResult } from '../packages/dev-workbench/lib/types/host/requirement-version-results.js'

const requirementId = 'DEMO-TODO-001'
const requirementVersionId = 'RV-DEMO-TODO-001-0001'
const timestamp = '2026-11-10T00:00:00Z'
const content = {
  title: 'Mark todo complete', moduleId: 'todo', priority: 'P1', risk: 'medium', source: 'synthetic',
  description: 'Draft only', acceptanceCriteria: [{ acId: 'DEMO-TODO-001-AC-001', text: 'Idempotent completion' }],
}
const version = {
  requirementId, requirementVersionId, content, contentHash: 'a'.repeat(64), contentHashFormat: 'requirement-content-v1',
  status: 'draft', createdAt: timestamp, createdBy: 'fixture', sourceVersionId: null, baseVersionId: null,
  legacyMigrationConfirmed: false, approvals: [], activation: null, supersededByVersionId: null, supersededAt: null,
}
const row = {
  requirement_id: requirementId, title: content.title, module_id: content.moduleId, priority: content.priority,
  risk: content.risk, source: content.source, description: content.description,
  acceptance_criteria: [{ ac_id: content.acceptanceCriteria[0].acId, text: content.acceptanceCriteria[0].text, status: 'draft' }],
  status: 'draft', revision: 1, updated: timestamp, updated_by: 'fixture',
}
const receipt = { ok: true, requirementId, requirementVersionId, versionId: requirementVersionId, revision: 1, replayed: false, version, row, warnings: [] }
function parse(operation, raw, action, context) {
  const invocation = TYPERT.invocations.find(item => String(item.id).endsWith(`/requirementVersion${operation}`))
  assert.ok(invocation?.result?.create, `missing generated result codec: ${operation}`)
  const value = requirementVersionResult(raw, action, context)
  const parsed = invocation.result.create().safeParse(value)
  assert.ok(parsed.success, `${operation}: ${JSON.stringify(parsed.error?.issues)}`)
  return parsed.data
}
const created = parse('CreateDraft', receipt, 'create-draft')
assert.equal(created.row.updated_at, timestamp)
assert.equal(created.row.updated, timestamp)
assert.equal(created.version.supersededByVersionId, null)
assert.equal(created.version.supersededAt, null)
assert.ok(!Object.hasOwn(receipt.row, 'updated_at'), 'must not mutate persisted receipt')
const replay = parse('CreateDraft', { ...receipt, replayed: true }, 'create-draft')
assert.equal(replay.replayed, true)
assert.equal(replay.requirementVersionId, requirementVersionId)
parse('RestoreAsDraft', receipt, 'restore-as-draft')
const fetched = parse('Get', version, 'get', { requirementId, requirementVersionId })
assert.equal(fetched.version.requirementVersionId, requirementVersionId)
const listed = parse('List', { ok: true, requirementId, revision: 1, activeVersionId: null, latestVersionId: requirementVersionId,
  legacyUnversioned: false, versionUnconfirmed: false, versions: [version], nextCursor: null }, 'list')
assert.equal(listed.versions[0].supersededAt, null)
const invalid = TYPERT.invocations.find(item => String(item.id).endsWith('/requirementVersionCreateDraft')).result.create()
const missingTimestamp = { ...row }; delete missingTimestamp.updated
assert.equal(invalid.safeParse(requirementVersionResult({ ...receipt, row: missingTimestamp }, 'create-draft')).success, false)
console.log('requirement version generated codecs: create, replay, restore, get, list and invalid timestamp passed')
