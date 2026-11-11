import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { renderToolResult, toolDescriptor } from '../../src/host/tools.ts'

interface Call { operation: string; projectId: string; body: Record<string, unknown>; mode: unknown }

/**
 * 只替换 Host 的 IO 边界：payload 直接返回伪造的 CLI JSON，用来验证「工具入参 → CLI operation/body」与「CLI JSON → 工具结果」两段映射。
 * 真实链路上 payload 负责项目登记校验、写锁与 stdin 传参，不在这里重复测。
 */
function service(reply: unknown) {
  const calls: Call[] = []
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    config: { workspaceRoot: { get: () => 'C:\\workbench-writes' }, pythonExecutable: { get: () => 'python' } },
    payload: async (operation: string, projectId: string, body: Record<string, unknown>, _signal?: AbortSignal, mode?: unknown) => {
      calls.push({ operation, projectId, body, mode })
      return reply
    },
  }) as unknown as TestWorkbench
  return { target, calls }
}

const conflictDetail = { currentRevision: 4, changes: { title: { before: '旧标题', after: '新标题' } } }

describe('ledger write tools', () => {
  it('creates a requirement through the requirement-create operation', async () => {
    const { target, calls } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 1, replayed: false, row: { requirement_id: 'GW-REQ-001' } })
    const request = { projectId: 'p', moduleId: '网关', title: '限流', priority: 'P1', risk: 'medium', description: '正文', acceptanceCriteria: ['给定超过阈值，当请求进入，则返回 429'] }
    const result = await target.requirementCreate(request)
    expect(calls[0]).toMatchObject({ operation: 'requirement-create', projectId: 'p' })
    expect(calls[0]!.body).toEqual(request)
    expect(result).toMatchObject({ ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 1, replayed: false })
    expect(JSON.parse(result.rowJson!)).toEqual({ requirement_id: 'GW-REQ-001' })
  })

  it('declares a module through the module-create operation', async () => {
    const { target, calls } = service({ ok: true, entity: 'module', entityId: '权限继承', revision: 0, replayed: false, row: { module_id: '权限继承', docs: 'docs/功能模块/权限继承' } })
    const request = { projectId: 'p', moduleId: '权限继承', name: '权限继承' }
    const result = await target.moduleCreate(request)
    expect(calls[0]).toMatchObject({ operation: 'module-create', projectId: 'p' })
    expect(calls[0]!.body).toEqual(request)
    expect(result).toMatchObject({ ok: true, entity: 'module', entityId: '权限继承' })
    const text = renderToolResult('moduleCreate', result)
    expect(text).toContain('权限继承')
    expect(text).toContain('docs/功能模块/权限继承')
    expect(text).toContain('新建需求')
  })

  it('passes expectedRevision and idempotencyKey through requirement-update', async () => {
    const { target, calls } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 3, replayed: true, row: {} })
    const result = await target.requirementUpdate({ projectId: 'p', requirementId: 'GW-REQ-001', expectedRevision: 2, addAcceptanceCriteria: ['给定失败，当重试，则只写一次'], idempotencyKey: 'k-1' })
    expect(calls[0]!.operation).toBe('requirement-update')
    expect(calls[0]!.body).toMatchObject({ projectId: 'p', requirementId: 'GW-REQ-001', expectedRevision: 2, addAcceptanceCriteria: ['给定失败，当重试，则只写一次'], idempotencyKey: 'k-1' })
    expect(result).toMatchObject({ ok: true, revision: 3, replayed: true })
  })

  it('sends changes as a JSON object and keeps ok:false out of the exception path', async () => {
    const { target, calls } = service({ ok: false, error: { code: 'CONFLICT', message: 'revision 不匹配', detail: conflictDetail } })
    const result = await target.entityPatch({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', expectedRevision: 2, changes: '{"title":"新标题"}', idempotencyKey: 'k-2' })
    expect(calls[0]).toMatchObject({ operation: 'entity-patch', projectId: 'p' })
    expect(calls[0]!.body).toMatchObject({ entity: 'requirement', entityId: 'GW-REQ-001', expectedRevision: 2, changes: { title: '新标题' }, idempotencyKey: 'k-2' })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('CONFLICT')
    expect(result.errorMessage).toBe('revision 不匹配')
    // detail 原样透传：Host 不改写、不裁剪，渲染层按需解析。
    expect(JSON.parse(result.errorDetailJson!)).toEqual(conflictDetail)
  })

  it('rejects changes that are not a JSON object before touching the ledger', async () => {
    const { target, calls } = service({ ok: true })
    await expect(target.entityPatch({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', expectedRevision: 1, changes: 'not-json' }))
      .rejects.toThrow(/changes 不是合法 JSON/)
    await expect(target.entityPatch({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', expectedRevision: 1, changes: '["title"]' }))
      .rejects.toThrow(/changes 必须是 JSON 对象文本/)
    expect(calls).toHaveLength(0)
  })

  it('previews without taking the mutation lock', async () => {
    const { target, calls } = service({ ok: true, wouldConflict: true, currentRevision: 5, before: { title: '旧标题' }, after: { title: '新标题' }, diff: [{ field: 'title', before: '旧标题', after: '新标题' }] })
    const preview = await target.writePreview({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', changes: '{"title":"新标题"}', expectedRevision: 2 })
    expect(calls[0]).toMatchObject({ operation: 'write-preview', projectId: 'p' })
    expect(calls[0]!.mode).toBe(false)
    expect(calls[0]!.body).toMatchObject({ changes: { title: '新标题' }, expectedRevision: 2 })
    expect(preview).toMatchObject({ ok: true, wouldConflict: true, currentRevision: 5 })
    expect(JSON.parse(preview.beforeJson!)).toEqual({ title: '旧标题' })
    expect(JSON.parse(preview.afterJson!)).toEqual({ title: '新标题' })
    expect(JSON.parse(preview.diffJson!)).toEqual([{ field: 'title', before: '旧标题', after: '新标题' }])
    expect(renderToolResult('writePreview', preview)).toContain('expectedRevision=5')
  })

  it('validates without writing and reports the field errors', async () => {
    const { target, calls } = service({ ok: true, entity: 'requirement', errors: [] })
    const result = await target.validateEntity({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', changes: '{"title":"限流"}' })
    expect(calls[0]).toMatchObject({ operation: 'validate-entity', projectId: 'p' })
    expect(calls[0]!.mode).toBe(false)
    expect(calls[0]!.body).toMatchObject({ changes: { title: '限流' } })
    expect(result.ok).toBe(true)
    expect(renderToolResult('validateEntity', result)).toContain('校验通过')
  })

  it('renders failed validation with its field codes instead of UNKNOWN', async () => {
    const { target } = service({ ok: false, entity: 'feedback', entityId: '', errors: [{ field: 'title', code: 'invalid_type', message: 'title 必须是字符串' }] })
    const result = await target.validateEntity({ projectId: 'p', entity: 'feedback', changes: '{"title":123}' })
    expect(result.ok).toBe(false)
    const text = renderToolResult('validateEntity', result)
    expect(text).toContain('校验不通过')
    expect(text).toContain('title（invalid_type）')
    expect(text).not.toContain('UNKNOWN')
  })

  it('omits changes for a pure entity validation', async () => {
    const { target, calls } = service({ ok: true, entity: 'requirement', errors: [] })
    await target.validateEntity({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001' })
    expect(calls[0]!.body.changes).toBeUndefined()
  })
})

describe('ledger write tool text', () => {
  it('tells the agent to preview first after CONFLICT', () => {
    const text = renderToolResult('entityPatch', { ok: false, errorCode: 'CONFLICT', errorMessage: 'revision 不匹配', errorDetailJson: JSON.stringify(conflictDetail) })
    expect(text).toContain('CONFLICT')
    expect(text).toContain('revision 4')
    expect(text).toContain('dsh_dev_write_preview')
  })

  it('explains FROZEN and VALIDATION with the next action', () => {
    const frozen = renderToolResult('requirementUpdate', { ok: false, errorCode: 'FROZEN', errorMessage: 'active 需求正文已冻结', errorDetailJson: '{}' })
    expect(frozen).toContain('FROZEN')
    expect(frozen).toContain('status')
    const validation = renderToolResult('requirementCreate', { ok: false, errorCode: 'VALIDATION', errorMessage: '字段校验失败', errorDetailJson: JSON.stringify({ errors: [{ field: 'acceptance_criteria[0].text', code: 'required', message: '缺少判据' }] }) })
    expect(validation).toContain('VALIDATION')
    expect(validation).toContain('acceptance_criteria[0].text')
    expect(validation).toContain('按上面列出的字段与错误码修正')
  })

  it('renders the per-field error code so unknown_field and invalid_type are distinguishable', () => {
    const text = renderToolResult('entityPatch', { ok: false, errorCode: 'VALIDATION', errorMessage: 'requirement 写入字段不合法', errorDetailJson: JSON.stringify({ errors: [{ field: 'not_a_field', code: 'unknown_field', message: '不支持写入字段' }, { field: 'title', code: 'invalid_type', message: '应为字符串' }] }) })
    expect(text).toContain('not_a_field（unknown_field）')
    expect(text).toContain('title（invalid_type）')
  })

  it('summarizes a successful write instead of dumping the CLI JSON', () => {
    const text = renderToolResult('requirementCreate', { ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 1, replayed: false, rowJson: JSON.stringify({ requirement_id: 'GW-REQ-001', title: '很长的正文'.repeat(50) }) })
    expect(text).toContain('GW-REQ-001')
    expect(text).toContain('revision 1')
    expect(text).not.toContain('{"')
    expect(text).not.toContain('requirement_id')
    expect(text.length).toBeLessThan(200)
  })

  it('notes idempotent replays without claiming a second write', () => {
    const text = renderToolResult('requirementUpdate', { ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 3, replayed: true })
    expect(text).toContain('幂等重放')
    expect(text).toContain('GW-REQ-001')
  })
})

describe('ledger write tool descriptors', () => {
  it('exposes the six contract tool names', () => {
    const expected: Record<string, string> = {
      moduleCreate: 'dsh_dev_module_create',
      requirementCreate: 'dsh_dev_requirement_create',
      requirementUpdate: 'dsh_dev_requirement_update',
      entityPatch: 'dsh_dev_entity_patch',
      writePreview: 'dsh_dev_write_preview',
      validateEntity: 'dsh_dev_validate_entity',
    }
    for (const [key, name] of Object.entries(expected)) expect(toolDescriptor(key).name).toBe(name)
  })

  it('states the ledger write rules the agent must follow', () => {
    const patch = toolDescriptor('entityPatch').description
    expect(patch).toContain('expectedRevision')
    expect(patch).toContain('CONFLICT')
    expect(patch).toContain('dsh_dev_write_preview')
    expect(patch).toContain('JSON对象文本')
    expect(toolDescriptor('requirementUpdate').description).toContain('dsh_dev_create_requirement_draft')
    expect(toolDescriptor('requirementCreate').description).toContain('REQUIREMENT_VERSION_REQUIRED')
    // 新项目第一条需求必须先声明模块：工具描述要写清这一步，否则 Agent 会去原生 edit 台账。
    const module = toolDescriptor('moduleCreate').description
    expect(module).toContain('modules')
    expect(module).toContain('requirements.yaml')
    expect(module).toContain('duplicate')
    expect(toolDescriptor('writePreview').description).toContain('dsh_dev_compare_requirement_versions')
  })
})

/**
 * 工具输出必须能过 harness 的 lossless JSON 边界：带 undefined 键的对象会让 Agent 收到
 * `"..." must be a lossless JSON value`，写入其实已成功，调用方却以为失败并重试。
 */
describe('ledger write tool output stays lossless JSON', () => {
  const lossless = (value: unknown): string[] => {
    const violations: string[] = []
    const walk = (node: unknown, path: string) => {
      if (node === undefined) violations.push(path)
      else if (Array.isArray(node)) node.forEach((item, index) => walk(item, `${path}[${index}]`))
      else if (node !== null && typeof node === 'object') for (const [key, item] of Object.entries(node)) walk(item, `${path}.${key}`)
    }
    walk(value, '$')
    return violations
  }

  it('drops undefined keys when the CLI omits row and error fields', async () => {
    const { target } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-001', revision: 1 })
    const created = await target.requirementCreate({ projectId: 'p', moduleId: '网关', title: '限流', priority: 'P1', risk: 'medium', description: '正文', acceptanceCriteria: ['给定超过阈值，当请求进入，则返回 429'] })
    expect(lossless(created)).toEqual([])
    expect(Object.prototype.hasOwnProperty.call(created, 'rowJson')).toBe(false)
  })

  it('drops undefined keys on the failure path as well', async () => {
    const { target } = service({ ok: false, error: { code: 'CONFLICT', message: 'raced' } })
    const patched = await target.entityPatch({ projectId: 'p', entity: 'feedback', entityId: 'FB-1', expectedRevision: 1, changes: '{"status":"closed"}' })
    expect(lossless(patched)).toEqual([])
    expect(patched.errorCode).toBe('CONFLICT')
  })

  it('keeps preview results lossless when the CLI reports no diff', async () => {
    const { target } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-001', wouldConflict: true, currentRevision: 9 })
    const preview = await target.writePreview({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-001', expectedRevision: 2, changes: '{"title":"新标题"}' })
    expect(lossless(preview)).toEqual([])
    expect(preview).toMatchObject({ wouldConflict: true, currentRevision: 9 })
  })
})

/**
 * 写协议的告警（首次回写会归一化整份台账、校验 warning）过去被 Host 丢弃，Agent 只看到
 * 「已写入…」一行，等于把「这次写入代价很大」这条信息吃掉。
 */
describe('ledger write warnings reach the agent', () => {
  const normalization = '台账 requirements.yaml 尚有 28 行注释：首次写入会把整份文件归一化，建议先运行 ledger-normalize 做一次性无逻辑变更提交'

  it('passes CLI warnings across the remote boundary and into the tool text', async () => {
    const { target } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-012', revision: 2, warnings: [normalization] })
    const patched = await target.entityPatch({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-012', expectedRevision: 1, changes: '{"title":"新标题"}' })
    expect(JSON.parse(patched.warningsJson!)).toEqual([normalization])
    const text = renderToolResult('entityPatch', patched)
    expect(text).toContain('revision 2')
    expect(text).toContain('ledger-normalize')
    expect(text).toContain('注意：')
  })

  it('reads object-shaped warnings by their message', () => {
    const text = renderToolResult('writePreview', { ok: true, entity: 'requirement', entityId: 'GW-REQ-012', currentRevision: 2, warningsJson: JSON.stringify([{ field: 'description', code: 'empty', message: 'description 为空' }]) })
    expect(text).toContain('description 为空')
  })

  it('stays lossless and warning-free when the CLI sends none', async () => {
    const { target } = service({ ok: true, entity: 'requirement', entityId: 'GW-REQ-012', revision: 1 })
    const patched = await target.entityPatch({ projectId: 'p', entity: 'requirement', entityId: 'GW-REQ-012', expectedRevision: 0, changes: '{"title":"新标题"}' })
    expect(Object.prototype.hasOwnProperty.call(patched, 'warningsJson')).toBe(false)
    expect(renderToolResult('entityPatch', patched)).not.toContain('注意：')
  })
})

/**
 * 旧台账写操作（反馈 / 缺陷 / 方案）过去把 CLI 的错误信封当行返回，Remote 的行契约校验
 * 直接判 invalid output —— 调用方既看不到 CONFLICT 也拿不到当前 revision（findings F22）。
 * 现在统一映射成 LedgerWriteResult：成功带 rowJson，失败带 errorCode / errorDetailJson。
 */
describe('legacy ledger writes keep an envelope both branches satisfy', () => {
  it('maps a successful row into rowJson', async () => {
    const { target, calls } = service({ ok: true, id: 'FB-1', title: '问题', revision: 2 })
    const result = await target.updateFeedback({ projectId: 'p', feedbackId: 'FB-1', status: 'closed' })
    expect(result).toEqual({ ok: true, rowJson: JSON.stringify({ id: 'FB-1', title: '问题', revision: 2 }) })
    expect(calls[0]!.operation).toBe('update-feedback')
  })

  it('turns a CONFLICT envelope into errorCode instead of an invalid output', async () => {
    const { target } = service({ ok: false, error: { code: 'CONFLICT', message: 'revision 冲突：当前 4，请求 3', detail: { currentRevision: 4 } } })
    const result = await target.updateDefect({ projectId: 'p', defectId: 'D-1', status: 'closed' })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('CONFLICT')
    expect(JSON.parse(result.errorDetailJson!)).toEqual({ currentRevision: 4 })
    const text = renderToolResult('updateDefect', result)
    expect(text).toContain('错误码：CONFLICT')
    expect(text).toContain('currentRevision')
  })

  it('keeps CAS warnings on the success branch', async () => {
    const warning = '未提供 expectedRevision：本次覆盖没有并发校验，可能覆盖他人的改动'
    const { target } = service({ ok: true, id: 'PR-1', revision: 2, warnings: [warning] })
    const result = await target.updateProposal({ projectId: 'p', proposalId: 'PR-1', status: 'implemented' })
    expect(JSON.parse(result.warningsJson!)).toEqual([warning])
    const text = renderToolResult('updateProposal', result)
    expect(text).toContain('未提供 expectedRevision')
    expect(text).toContain('（revision 2）')
    expect(text).toContain('继续改动时用这次返回的 revision 作为 expectedRevision')
  })
})
