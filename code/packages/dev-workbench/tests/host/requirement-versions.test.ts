import { internalRegistry } from '../../src/shared/registry.ts'
import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { withCallerSession } from '../../src/host/call-session.ts'
import { renderToolResult, toolDescriptor } from '../../src/host/tools.ts'

interface Call { operation: string; projectId: string; body: Record<string, unknown>; mode: unknown; signal: unknown }

function service(reply: unknown) {
  const calls: Call[] = []
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    payload: async (operation: string, projectId: string, body: Record<string, unknown>, signal?: AbortSignal, mode?: unknown) => {
      calls.push({ operation, projectId, body, mode, signal })
      return reply
    },
  }) as unknown as TestWorkbench
  return { target, calls }
}

const version = {
  requirementVersionId: 'RV-DEMO-AUTH-002-0001',
  requirementId: 'DEMO-AUTH-002',
  content: {
    title: '找回密码',
    moduleId: 'auth',
    priority: 'P0',
    risk: 'medium',
    source: '需求池',
    description: '用户可通过邮箱重置密码',
    acceptanceCriteria: [{ acId: 'DEMO-AUTH-002-AC-001', text: '给定邮箱当提交则发送邮件' }],
  },
  contentHash: 'a'.repeat(64),
  contentHashFormat: 'requirement-content-v1',
  status: 'draft',
  createdAt: '2026-11-10T00:00:00Z',
  createdBy: 'alice',
  sourceVersionId: null,
  legacyMigrationConfirmed: false,
  approvals: [],
  activation: null,
}

const losslessViolations = (value: unknown): string[] => {
  const violations: string[] = []
  const walk = (node: unknown, path: string) => {
    if (node === undefined) violations.push(path)
    else if (Array.isArray(node)) node.forEach((item, index) => walk(item, `${path}[${index}]`))
    else if (node !== null && typeof node === 'object') for (const [key, item] of Object.entries(node)) walk(item, `${path}.${key}`)
  }
  walk(value, '$')
  return violations
}

describe('requirement version tool routing', () => {
  it('maps get to a read-only CLI action', async () => {
    const { target, calls } = service(version)
    const result = await target.requirementVersionGet({ projectId: 'p', requirementId: 'DEMO-AUTH-002', requirementVersionId: version.requirementVersionId })
    expect(calls).toEqual([{ operation: 'requirement-versions', projectId: 'p', body: { action: 'get', requirementId: 'DEMO-AUTH-002', requirementVersionId: version.requirementVersionId }, mode: false, signal: undefined }])
    expect(result).toMatchObject({ ok: true, action: 'get', requirementId: version.requirementId, requirementVersionId: version.requirementVersionId, version })
  })

  it('maps list pagination to a read-only CLI action', async () => {
    const reply = { ok: true, requirementId: 'DEMO-AUTH-002', revision: 3, activeVersionId: null, latestVersionId: version.requirementVersionId, legacyUnversioned: false, versionUnconfirmed: false, versions: [version], nextCursor: '20' }
    const { target, calls } = service(reply)
    const result = await target.requirementVersionList({ projectId: 'p', requirementId: 'DEMO-AUTH-002', limit: 20, cursor: '10' })
    expect(calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'list', requirementId: 'DEMO-AUTH-002', limit: 20, cursor: '10' }, mode: false })
    expect(result).toMatchObject(reply)
    expect(losslessViolations(result)).toEqual([])
  })

  it('maps compare without requiring a requirement ID', async () => {
    const reply = { ok: true, requirementId: 'DEMO-AUTH-002', fromVersionId: 'RV-1', toVersionId: 'RV-2', changedFields: ['description'], before: version.content, after: { ...version.content, description: '新正文' }, sameContent: false }
    const { target, calls } = service(reply)
    const result = await target.requirementVersionCompare({ projectId: 'p', fromVersionId: 'RV-1', toVersionId: 'RV-2' })
    expect(calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'compare', fromVersionId: 'RV-1', toVersionId: 'RV-2' }, mode: false })
    expect(result).toMatchObject(reply)
  })

  it('maps activation preflight to a read-only action', async () => {
    const reply = { ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: version.requirementVersionId, revision: 2, contentHash: version.contentHash, approvalId: 'RVA-1' }
    const { target, calls } = service(reply)
    const result = await target.requirementVersionActivationPreflight({ projectId: 'p', requirementVersionId: version.requirementVersionId })
    expect(calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'activation-preflight', requirementVersionId: version.requirementVersionId }, mode: false })
    expect(result).toMatchObject(reply)
  })

  it('passes a complete create-draft request through the default mutation lock', async () => {
    const request = {
      projectId: 'p', expectedRevision: 0, idempotencyKey: 'create-1', moduleId: 'auth', title: '找回密码', priority: 'P0', risk: 'medium', source: '需求池', description: '用户可通过邮箱重置密码',
      acceptanceCriteria: ['给定邮箱当提交则发送邮件'],
    }
    const { target, calls } = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: version.requirementVersionId, revision: 1, replayed: false, version, row: {}, warnings: [] })
    const result = await target.requirementVersionCreateDraft(request)
    const { projectId: _projectId, ...body } = request
    expect(calls[0]).toEqual({ operation: 'requirement-versions', projectId: 'p', body: { action: 'create-draft', request: body }, mode: undefined, signal: undefined })
    expect(result).toMatchObject({ ok: true, action: 'create-draft', requirementVersionId: version.requirementVersionId, revision: 1, version })
  })

  it('preserves nullable supersession and maps the runtime ledger updated value to the existing API alias', async () => {
    const runtimeVersion = { ...version, supersededByVersionId: null, supersededAt: null }
    const updated = '2026-11-10T00:00:00Z'
    const row = { requirement_id: version.requirementId, title: version.content.title, module_id: 'auth', priority: 'P0', risk: 'medium', source: version.content.source, description: version.content.description, acceptance_criteria: [{ ac_id: 'DEMO-AUTH-002-AC-001', text: 'AC', status: 'draft' }], status: 'draft', revision: 1, updated, updated_by: 'alice' }
    const response = { ok: true, requirementId: version.requirementId, requirementVersionId: version.requirementVersionId, versionId: version.requirementVersionId, revision: 1, replayed: true, version: runtimeVersion, row, warnings: [] }
    const { target } = service(response)
    const result = await target.requirementVersionCreateDraft({ projectId: 'p', expectedRevision: 0, idempotencyKey: 'same-draft' })
    expect(result).toMatchObject({ ok: true, replayed: true, version: { supersededByVersionId: null, supersededAt: null }, row: { updated, updated_at: updated } })
    expect(response.row).not.toHaveProperty('updated_at')
  })

  it('preserves update changes, CAS and idempotency in create-draft', async () => {
    const changes = { title: '找回密码（新）', description: '新正文', acceptanceCriteria: [{ acId: 'DEMO-AUTH-002-AC-001', text: '新判据' }], addAcceptanceCriteria: ['给定过期链接当提交则拒绝'] }
    const request = { projectId: 'p', requirementId: 'DEMO-AUTH-002', baseVersionId: 'RV-1', expectedRevision: 4, idempotencyKey: 'update-1', changes }
    const { target, calls } = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-2', revision: 5, replayed: true, version: { ...version, requirementVersionId: 'RV-2' }, warnings: [] })
    const result = await target.requirementVersionCreateDraft(request)
    expect(calls[0]!.body).toEqual({ action: 'create-draft', request: { requirementId: 'DEMO-AUTH-002', baseVersionId: 'RV-1', expectedRevision: 4, idempotencyKey: 'update-1', changes } })
    expect(result).toMatchObject({ action: 'create-draft', revision: 5, replayed: true })
  })

  it('maps restore-as-draft and keeps its source context', async () => {
    const request = { projectId: 'p', requirementVersionId: 'RV-1', expectedRevision: 3, idempotencyKey: 'restore-1', reason: '回退验证' }
    const restored = { ...version, requirementVersionId: 'RV-2', sourceVersionId: 'RV-1' }
    const { target, calls } = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-2', revision: 4, replayed: false, version: restored, warnings: [] })
    const result = await target.requirementVersionRestoreAsDraft(request)
    expect(calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'restore-as-draft', requirementVersionId: 'RV-1', request: { expectedRevision: 3, idempotencyKey: 'restore-1', reason: '回退验证' } }, mode: undefined })
    expect(result).toMatchObject({ action: 'restore-as-draft', requirementVersionId: 'RV-2', version: restored })
  })
})

describe('requirement version human decisions', () => {
  it('rejects approve and activate when an Agent session is present', async () => {
    const { target, calls } = service({ ok: true })
    await withCallerSession('agent-session', async () => {
      await expect(target.requirementVersionApprove({ projectId: 'p', requirementVersionId: 'RV-1', request: { decision: 'approved', reviewer: 'a', reason: 'ok', expectedRevision: 1, idempotencyKey: 'approve-1' } })).rejects.toThrow('Only a human can approve a requirement version')
      await expect(target.requirementVersionActivate({ projectId: 'p', requirementVersionId: 'RV-1', request: { expectedRevision: 2, idempotencyKey: 'activate-1', evidence: { complete: true, checkedAt: '2026-11-10T00:00:00Z', validUntil: '2999-01-01T00:00:00Z', requirementRevision: 2, contentHash: version.contentHash, productAssetRevision: 'none@0', testCaseRevision: 'none@0' } } })).rejects.toThrow('Only a human can activate a requirement version')
    })
    expect(calls).toEqual([])
  })

  it('lets human page calls map approve and activate payloads', async () => {
    const approval = { approvalId: 'RVA-1', decision: 'approved', requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', contentHash: version.contentHash, requirementRevision: 2, reviewer: 'reviewer', reason: '评审通过', approvedAt: '2026-11-10T01:00:00Z' }
    const approveService = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', revision: 2, replayed: false, approval, version: { ...version, status: 'review', approvals: [approval] }, warnings: [] })
    const approvalResult = await approveService.target.requirementVersionApprove({ projectId: 'p', requirementVersionId: 'RV-1', request: { decision: 'approved', reviewer: 'reviewer', reason: '评审通过', expectedRevision: 1, idempotencyKey: 'approve-1', contentHash: version.contentHash } })
    expect(approveService.calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'approve', requirementVersionId: 'RV-1', request: { decision: 'approved', reviewer: 'reviewer', reason: '评审通过', expectedRevision: 1, idempotencyKey: 'approve-1', contentHash: version.contentHash } }, mode: undefined })
    expect(approvalResult).toMatchObject({ action: 'approve', approval, version: { status: 'review' } })

    const evidence = { complete: true, checkedAt: '2026-11-10T00:00:00Z', validUntil: '2999-01-01T00:00:00Z', requirementRevision: 2, contentHash: version.contentHash, productAssetRevision: 'none@0', testCaseRevision: 'none@0' }
    const activateService = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', previousVersionId: null, revision: 3, replayed: false, version: { ...version, status: 'active' }, eventDeliveryPending: true, warnings: ['P1/P2 pending'] })
    const activated = await activateService.target.requirementVersionActivate({ projectId: 'p', requirementVersionId: 'RV-1', request: { expectedRevision: 2, idempotencyKey: 'activate-1', evidence } })
    expect(activateService.calls[0]).toMatchObject({ operation: 'requirement-versions', projectId: 'p', body: { action: 'activate', requirementVersionId: 'RV-1', request: { expectedRevision: 2, idempotencyKey: 'activate-1', evidence } }, mode: undefined })
    expect(activated).toMatchObject({ action: 'activate', eventDeliveryPending: true, version: { status: 'active' } })
  })
})

describe('requirement version errors and output contract', () => {
  it('flattens the backend inline fail-closed error', async () => {
    const detail = { requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', referenceResult: { status: 'unknown' } }
    const { target } = service({ ok: false, errorCode: 'EXECUTION_REFERENCE_UNKNOWN', message: '外部执行引用未知或仍然存在，拒绝启用', detail })
    const result = await target.requirementVersionActivationPreflight({ projectId: 'p', requirementVersionId: 'RV-1' })
    expect(result).toEqual({ ok: false, action: 'activation-preflight', errorCode: 'EXECUTION_REFERENCE_UNKNOWN', errorMessage: '外部执行引用未知或仍然存在，拒绝启用', errorDetailJson: JSON.stringify(detail) })
    expect(losslessViolations(result)).toEqual([])
  })

  it('flattens the CLI outer error envelope', async () => {
    const detail = { currentRevision: 4, expectedRevision: 3 }
    const { target } = service({ ok: false, error: { code: 'CAS_CONFLICT', message: '需求 revision 已变化', detail } })
    const result = await target.requirementVersionCreateDraft({ projectId: 'p', requirementId: 'DEMO-AUTH-002', expectedRevision: 3, idempotencyKey: 'update-1', changes: { title: '新标题' } })
    expect(result).toEqual({ ok: false, action: 'create-draft', errorCode: 'CAS_CONFLICT', errorMessage: '需求 revision 已变化', errorDetailJson: JSON.stringify(detail) })
  })

  it('preserves fail-closed state projection damage through the tool contract', async () => {
    const detail = { requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', field: 'status' }
    const { target } = service({ ok: false, error: { code: 'STATE_PROJECTION_INVALID', message: '版本生命周期字段 status 与事件投影不一致', detail } })
    const result = await target.requirementVersionGet({ projectId: 'p', requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1' })
    expect(result).toEqual({ ok: false, action: 'get', errorCode: 'STATE_PROJECTION_INVALID', errorMessage: '版本生命周期字段 status 与事件投影不一致', errorDetailJson: JSON.stringify(detail) })
    expect(losslessViolations(result)).toEqual([])
  })

  it('keeps success output lossless when optional values are absent', async () => {
    const { target } = service({ ok: true, requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', revision: 1, replayed: false, version, warnings: [] })
    const result = await target.requirementVersionCreateDraft({ projectId: 'p', expectedRevision: 0, idempotencyKey: 'create-1', moduleId: 'auth', title: '找回密码', priority: 'P0', risk: 'medium', description: '正文', acceptanceCriteria: ['给定邮箱当提交则发送邮件'] })
    expect(losslessViolations(result)).toEqual([])
  })
})

describe('requirement version descriptors and renderers', () => {
  it('exposes eight stable Agent tool names', () => {
    const expected: Record<string, string> = {
      requirementVersionGet: 'dsh_dev_requirement_version_get',
      requirementVersionList: 'dsh_dev_list_requirement_versions',
      requirementVersionCreateDraft: 'dsh_dev_create_requirement_draft',
      requirementVersionCompare: 'dsh_dev_compare_requirement_versions',
      requirementVersionRestoreAsDraft: 'dsh_dev_restore_requirement_version_as_draft',
      requirementVersionApprove: 'dsh_dev_approve_requirement_version',
      requirementVersionActivationPreflight: 'dsh_dev_preflight_requirement_activation',
      requirementVersionActivate: 'dsh_dev_activate_requirement_version',
    }
    for (const [key, name] of Object.entries(expected)) expect(toolDescriptor(key).name).toBe(name)
  })

  it('distinguishes top-level creation fields from revision changes and preserves AC identifiers', () => {
    const description = toolDescriptor('requirementVersionCreateDraft').description
    for (const field of ['changes', 'baseVersionId', 'acId', 'acceptanceCriteria']) expect(description).toContain(field)
  })

  it('tells Agents that approval and activation stay human decisions', () => {
    expect(toolDescriptor('requirementVersionCreateDraft').description).toContain('expectedRevision')
    expect(toolDescriptor('requirementVersionCreateDraft').description).toContain('idempotencyKey')
    expect(toolDescriptor('requirementVersionRestoreAsDraft').description).toContain('新 Draft')
    expect(toolDescriptor('requirementVersionApprove').description).toContain('人工')
    expect(toolDescriptor('requirementVersionActivate').description).toContain('人工')
  })

  it('renders the exact immutable version body and all ACs for the scoped read-only reviewer', () => {
    const reply = { ok: true, action: 'get', requirementId: version.requirementId, requirementVersionId: version.requirementVersionId, version, warnings: ['历史版本'] }
    const text = renderToolResult('requirementVersionGet', reply)
    expect(text).toContain('历史可读不等于具有执行资格')
    const payload = JSON.parse(text.slice(text.indexOf('\n') + 1))
    expect(payload).toEqual(reply)
    expect(payload.version.content.acceptanceCriteria[0].text).toBe(version.content.acceptanceCriteria[0].text)
  })

  it('renders exact list revision, pagination and version identities without duplicating full version bodies', () => {
    const reply = { ok: true, action: 'list', requirementId: version.requirementId, revision: 3, activeVersionId: null, latestVersionId: version.requirementVersionId, legacyUnversioned: false, versionUnconfirmed: false, versions: [version], nextCursor: '20' }
    const text = renderToolResult('requirementVersionList', reply)
    const payload = JSON.parse(text.slice(text.indexOf('\n') + 1))
    expect(payload).toMatchObject({ requirementId: version.requirementId, revision: 3, activeVersionId: null, latestVersionId: version.requirementVersionId, nextCursor: '20', versions: [{ requirementVersionId: version.requirementVersionId, status: 'draft', contentHash: version.contentHash }] })
    expect(payload.versions[0]).not.toHaveProperty('content')
  })

  it('renders concrete next steps for create, restore, compare and fail-closed activation', () => {
    const created = renderToolResult('requirementVersionCreateDraft', { ok: true, action: 'create-draft', requirementId: 'DEMO-AUTH-002', requirementVersionId: 'RV-1', revision: 1, version: { status: 'draft', contentHash: version.contentHash } })
    expect(created).toContain('RV-1')
    expect(created).toContain('人工审批')
    expect(created).toContain('同一 idempotencyKey')

    const restored = renderToolResult('requirementVersionRestoreAsDraft', { ok: true, action: 'restore-as-draft', requirementVersionId: 'RV-2', revision: 2, version: { sourceVersionId: 'RV-1', status: 'draft' } })
    expect(restored).toContain('新的 Draft')
    expect(restored).toContain('RV-1')

    const comparison = renderToolResult('requirementVersionCompare', { ok: true, action: 'compare', requirementVersionId: 'RV-2', changedFields: ['description'] })
    expect(comparison).toContain('description')

    const blocked = renderToolResult('requirementVersionActivationPreflight', { ok: false, action: 'activation-preflight', errorCode: 'EXECUTION_REFERENCE_UNKNOWN', errorMessage: '外部执行引用未知或仍然存在，拒绝启用' })
    expect(blocked).toContain('拒绝启用')
    expect(blocked).toContain('人工')
  })
})


it('returns pending until the exact SuperAgent acknowledgement is durable', async () => {
  const eventId = 'RVE-00000004', receiptId = 'a'.repeat(64)
  const request = { projectId: 'p', requirementVersionId: version.requirementVersionId,
    request: { expectedRevision: 2, idempotencyKey: 'activation', evidence: {
      complete: true, checkedAt: '2026-11-10T00:00:00Z', validUntil: '2999-01-01T00:00:00Z',
      requirementRevision: 2, contentHash: version.contentHash, productAssetRevision: 'none@0', testCaseRevision: 'none@0',
    } } }
  const reply = () => ({ ok: true, requirementVersionId: version.requirementVersionId, requirementId: version.requirementId,
    revision: 3, replayed: false, version: { ...version, status: 'active' }, eventDeliveryPending: true,
    deliveryEventId: eventId, warnings: ['启用事件尚未收到 SuperAgent 持久回执，宿主将继续重试'] })
  let received: string | undefined
  const deliveries: string[][] = []
  internalRegistry.set('requirement-activation-receiver', { deliver: async (projectId: string, id: string) => {
    deliveries.push([projectId, id]); return received
  } })
  const pending = await service(reply()).target.requirementVersionActivate(request)
  expect(pending.eventDeliveryPending).toBe(true)
  expect(pending.deliveryReceiptId).toBeUndefined()
  received = receiptId
  const delivered = await service(reply()).target.requirementVersionActivate(request)
  expect(delivered.eventDeliveryPending).toBe(false)
  expect(delivered.deliveryReceiptId).toBe(receiptId)
  expect(delivered.warnings).toEqual([])
  expect(deliveries).toEqual([['p', eventId], ['p', eventId]])
})
