import { describe, expect, it } from 'vitest'
import { buildAgentPrompt } from '../../src/client/agent.js'
import { INTAKE_DOCUMENT_MAX, INTAKE_DOCUMENT_MIN, REQUIREMENT_INTENT_MIN, batchRequirementTask, continueRequirementTask, documentIntakeTask, matchDuplicateRequirements, moduleManageTask, parseBatchLines, requirementTask } from '../../src/client/requirementTasks.js'

const requirements = [
  { id: 'DEV_WORKBENCH-GATEWAY-001', title: '未认证访问被拒绝并返回 401' },
  { id: 'DEV_WORKBENCH-REQ-003', title: '验收标准可观测并覆盖正常边界异常与非功能' },
  { id: 'DEV_WORKBENCH-REQ-005', title: '需求页可唤起需求 Agent 并携带完整任务上下文' },
]
describe('requirement duplicate hint', () => {
  it('suggests existing requirements that share wording with the new intent', () => {
    const hits = matchDuplicateRequirements('希望需求页能唤起 Agent 并带上上下文', requirements)
    expect(hits.map(row => row.id)).toContain('DEV_WORKBENCH-REQ-005')
    expect(hits.length).toBeLessThanOrEqual(3)
  })
  it('stays quiet when the intent shares nothing with existing titles', () => {
    expect(matchDuplicateRequirements('财务月末批量导出对账差异', requirements)).toEqual([])
  })
  it('ignores intents too short to compare', () => {
    expect(matchDuplicateRequirements('   ', requirements)).toEqual([])
  })
})
describe('requirement task payload', () => {
  const base = { moduleId: '需求编写', intent: '希望按模块统计评审通过率', moduleOptions: ['网关', '需求编写'], existingRequirementIds: ['dev-workbench-REQ-001'] }
  it('requires a complete immutable draft snapshot with CAS and idempotency', () => {
    const task = requirementTask({ ...base, mode: 'create' })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.mode).toBe('create')
    expect(task.moduleId).toBe('需求编写')
    expect(task.intent).toBe(base.intent)
    const expected = (task.expected || []).join(' ')
    expect(expected).toContain('dsh_dev_create_requirement_draft')
    expect(expected).toContain('完整快照')
    expect(expected).toContain('expectedRevision')
    expect(expected).toContain('idempotencyKey')
    expect(expected).toContain('人工审批')
    expect(expected).not.toContain('changes 追加一条记录')
    expect(expected).toContain('信息不足时一次只问 1 个关键问题')
  })
  it('create mode without a module lets the agent decide the owning module', () => {
    const task = requirementTask({ mode: 'create', intent: '希望按模块统计评审通过率', moduleOptions: ['网关', '需求编写'], existingRequirementIds: [] })
    expect(task.moduleId).toBeUndefined()
    const expected = (task.expected || []).join(' ')
    expect(expected).toContain('目标模块由页面留空')
    expect(expected).toContain('模块索引')
    expect(expected).toContain('不得要求用户先补模块')
  })
  it('marks a brand-new module so the agent updates modules, index and directory', () => {
    const task = requirementTask({ ...base, mode: 'create', moduleId: '结算对账', moduleIsNew: true })
    expect(task.moduleIsNew).toBe(true)
    expect((task.expected || []).join(' ')).toContain('新建模块')
  })
  it('keeps the source feedback on the task so the handoff can carry its origin', () => {
    const task = requirementTask({ ...base, mode: 'create', feedbackId: 'FB-20261102-001', handoffMode: 'task', title: '问题反馈转需求' })
    expect(task.feedbackId).toBe('FB-20261102-001')
    expect(task.handoffMode).toBe('task')
    const expected = task.expected.join('\n')
    expect(expected).toContain('dsh_dev_get_feedback')
    expect(expected).not.toContain('dsh_dev_get_feedback_workflow')
    expect(expected).not.toContain('dsh_dev_update_feedback_workflow')
    expect(expected).not.toContain('dsh_dev_create_requirement_draft')
    const consult = requirementTask({ ...base, mode: 'create', feedbackId: 'FB-20261102-001', handoffMode: 'consult' })
    expect(consult.expected.join('\n')).toContain('dsh_dev_get_feedback_workflow')
    expect(consult.expected.join('\n')).toContain('dsh_dev_create_requirement_draft')
    expect(task.title).toBe('问题反馈转需求')
  })
  it('refine mode keeps IDs stable and forbids renumbering', () => {
    const task = requirementTask({ ...base, mode: 'refine', requirementIds: ['DEV_WORKBENCH-REQ-003'] })
    expect(task.mode).toBe('refine')
    expect(task.requirementIds).toEqual(['DEV_WORKBENCH-REQ-003'])
    expect((task.expected || []).join(' ')).toContain('保持需求 ID 与 AC ID 不变')
  })
  it('review mode is read-only material preparation for active requirements', () => {
    const task = requirementTask({ ...base, mode: 'review', requirementIds: ['DEV_WORKBENCH-GATEWAY-001'] })
    expect(task.objective).toContain('评审材料')
    const expected = (task.expected || []).join(' ')
    expect(expected).toContain('不修改 active 需求')
    expect(expected).not.toContain('status: draft')
  })
  it('continues an existing requirement through the main agent task lane', () => {
    const task = continueRequirementTask({ id: 'DEV_WORKBENCH-REQ-003', source: 'docs/功能模块/requirements.yaml' })
    expect(task.handoffMode).toBe('task')
    expect(task.title).toBe('继续推进需求 DEV_WORKBENCH-REQ-003')
    expect(task.objective).toContain('DEV_WORKBENCH-REQ-003')
    expect(task.requirementIds).toEqual(['DEV_WORKBENCH-REQ-003'])
    expect(task.sources).toEqual(['docs/功能模块/requirements.yaml'])
    const expected = task.expected.join(' ')
    expect(expected).toContain('当前流程状态')
    expect(expected).toContain('一次只问 1 个问题')
    expect(expected).toContain('不要在对话里生成任务卡')
  })
  it('records the source anchor when the form supplies one', () => {
    const task = requirementTask({ ...base, mode: 'create', source: '用户 2026-10-23 口头确认' })
    expect(task.sources).toEqual(['用户 2026-10-23 口头确认'])
    expect(requirementTask({ ...base, mode: 'create' }).sources).toEqual([])
  })
  it('preserves feedback identity and requires review before writing', () => {
    const task = requirementTask({ ...base, mode: 'create', feedbackId: 'FB-001' })
    expect(task.feedbackId).toBe('FB-001')
    expect(task.expected.join(' ')).toContain('用户明确回复「通过」后才调用 dsh_dev_create_requirement_draft')
  })
  it('documents the minimum intent length used by the form', () => {
    expect(REQUIREMENT_INTENT_MIN).toBe(10)
  })
})

describe('requirement document intake task', () => {
  it('keeps the external document, source and release context in the handoff', () => {
    const task = documentIntakeTask({ title: '订单导出需求 V1.2', source: 'docs/项目资料/订单导出需求.md', content: '订单导出需要支持按状态筛选并生成 CSV。', releaseId: 'REL-001', releaseName: '订单版本' })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.documentIntake).toMatchObject({ title: '订单导出需求 V1.2', source: 'docs/项目资料/订单导出需求.md', releaseId: 'REL-001' })
    expect(task.documentIntake?.content).toContain('订单导出')
    expect(task.releaseId).toBe('REL-001')
    const expected = (task.expected || []).join(' ')
    expect(expected).toContain('转换表')
    expect(expected).toContain('影响模块表')
    expect(expected).toContain('基线文档缺口')
    expect(expected).toContain('dsh_dev_create_requirement_draft')
    expect(expected).toContain('只有 active 才允许保存')
    expect(expected).toContain('不加入版本台账')
  })

  it('keeps the dialog length bounds aligned with the task contract', () => {
    expect(INTAKE_DOCUMENT_MIN).toBe(20)
    expect(INTAKE_DOCUMENT_MAX).toBe(30000)
  })

  it('tells the agent to stop when a target module document is not active', () => {
    const prompt = buildAgentPrompt({
      workspaceRoot: 'C:/workspace', projectId: 'demo', projectPath: 'C:/workspace/demo', env: '',
      ...documentIntakeTask({ title: '订单导出需求', content: '订单导出需要支持按状态筛选并生成 CSV。' }),
    })
    expect(prompt).toContain('需求文档导入：订单导出需求')
    expect(prompt).toContain('本轮先转换、不落库')
    expect(prompt).toContain('任何模块未 active 时列出阻塞模块并停止')
    expect(prompt).toContain('不加入版本台账')
  })
})

describe('module maintenance and batch task payloads', () => {
  it('builds an add-submodule task with hierarchy guidance', () => {
    const task = moduleManageTask({ action: 'add-submodule', parentId: '项目管理', name: '需求管理', moduleOptions: ['项目管理'], existingRequirementIds: ['DEV_WORKBENCH-PM-001'] })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.moduleAction).toBe('add-submodule')
    expect(task.moduleId).toBe('项目管理/需求管理')
    expect(task.moduleName).toBe('需求管理')
    const expected = (task.expected || []).join(' ')
    expect(expected).toContain('/ 分层')
    expect(expected).toContain('active 需求')
  })
  it('builds a reorder task that keeps module ids and ownership', () => {
    const task = moduleManageTask({ action: 'reorder', order: ['项目管理', '项目管理/需求管理'], moduleOptions: ['项目管理', '项目管理/需求管理'] })
    expect(task.moduleAction).toBe('reorder')
    expect(task.moduleOrder).toEqual(['项目管理', '项目管理/需求管理'])
    expect(task.objective).toContain('顺序')
    expect((task.expected || []).join(' ')).toContain('不得改变 module_id')
  })
  it('builds a rename task that keeps stable IDs', () => {
    const task = moduleManageTask({ action: 'rename', moduleId: '项目管理/需求管理', name: '需求与验收' })
    expect(task.moduleAction).toBe('rename')
    expect(task.objective).toContain('重命名')
    expect((task.expected || []).join(' ')).toContain('保留所有需求 ID')
  })
  it('parses batch lines with explicit and default modules', () => {
    const parsed = parseBatchLines('项目管理/需求管理 | 希望按模块统计评审通过率\n反馈列表需要按严重度分组', '项目管理/问题反馈')
    expect(parsed.errors).toEqual([])
    expect(parsed.entries).toEqual([
      { moduleId: '项目管理/需求管理', intent: '希望按模块统计评审通过率' },
      { moduleId: '项目管理/问题反馈', intent: '反馈列表需要按严重度分组' },
    ])
  })
  it('parses lines without a module for agent-side assignment', () => {
    const parsed = parseBatchLines('希望按模块统计评审通过率', '')
    expect(parsed.errors).toEqual([])
    expect(parsed.entries).toEqual([{ moduleId: '', intent: '希望按模块统计评审通过率' }])
    const task = batchRequirementTask({ entries: parsed.entries, moduleOptions: ['项目管理'] })
    expect((task.expected || []).join(' ')).toContain('模块留空')
  })
  it('reports short intents and builds a batch task', () => {
    const parsed = parseBatchLines('太短', '项目管理')
    expect(parsed.entries).toEqual([])
    expect(parsed.errors.join(' ')).toContain('少于')
    const task = batchRequirementTask({ entries: [{ moduleId: '项目管理', intent: '希望按模块统计需求评审通过率' }], moduleOptions: ['项目管理'], existingRequirementIds: ['DEV_WORKBENCH-PM-001'] })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.batchRequirements).toEqual([{ moduleId: '项目管理', intent: '希望按模块统计需求评审通过率' }])
    expect((task.expected || []).join(' ')).toContain('逐条')
  })
})
