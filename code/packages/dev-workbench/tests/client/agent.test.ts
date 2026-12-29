import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, buildProjectInitPrompt, dispatchAgentTask, dispatchProjectInitSession, type AgentContext, type AgentServices, type ProjectInitAgentContext } from '../../src/client/agent.js'
import { showsEnvironment, taskLabels } from '../../src/client/modules/AgentTask.js'

const context: AgentContext = { workspaceRoot: 'C:/测试 workspace', projectId: 'oams', projectPath: 'C:/测试 workspace/oams', projectRoot: 'C:/测试 workspace/oams', env: 'test', objective: '补齐登录需求的功能设计与自动化', expected: ['更新需求关联与 CSV 步骤', '保留执行证据'], requirementIds: ['REQ-1'], caseIds: ['login'], nodeids: ['tests.py::test_login[second]'], runId: 'run-1', sources: ['requirements/login.yaml'] }
describe('Agent handoff', () => {
  it('isolates development planning and confirmation from test handoff', () => {
    const prompt = buildAgentPrompt({ ...context, preset: 'development-engineer' })
    for (const text of ['REQ-1', '项目根目录：C:/测试 workspace/oams', 'dsh_dev_create_proposal', '非空 plan', 'linkedRequirementIds', 'dsh_dev_get_proposals', '核对失败不得声称归档成功', 'draft', '等待用户明确同意开始开发', '单元测试', '不得修改已启用需求正文']) expect(prompt).toContain(text)
    expect(prompt).not.toContain('test-workflow')
    expect(prompt).not.toContain('正式测试由工程师在工作台手动启动')
  })
  it('carries stable project and instance identities plus expected assets in a reviewable prompt', () => {
    const prompt = buildAgentPrompt(context)
    for (const expected of ['C:/测试 workspace', 'oams', 'test', 'REQ-1', 'login', 'tests.py::test_login[second]', 'run-1', 'requirements/login.yaml', '更新需求关联与 CSV 步骤']) expect(prompt).toContain(expected)
    expect(prompt).toContain('原生权限')
    expect(prompt).toContain('未验证')
    expect(prompt).toContain('正式测试由工程师在工作台手动启动')
  })
  it('marks remote diff previews as restricted evidence before impact analysis handoff', () => {
    const prompt = buildAgentPrompt({ ...context, analysisId: 'impact-1', planId: 'plan-1' })
    expect(prompt).toContain('impact-1'); expect(prompt).toContain('plan-1')
    expect(prompt).toContain('受限只读差异摘要'); expect(prompt).toContain('diffTruncated=true')
  })
  it('states the project root so the agent can see both code and workspace directories', () => {
    const prompt = buildAgentPrompt(context)
    expect(prompt).toContain('项目根目录：C:/测试 workspace/oams')
  })
  it('creates the correct workspace and test preset then submits once before opening the session', async () => {
    const events: unknown[] = []
    const services = {
      workspaces: { create: async (request: unknown) => { events.push(['workspace', request]); return { workspaceId: 'w-1' } } },
      sessions: {
        create: async (request: unknown) => { events.push(['session', request]); return 's-1' },
        using: async (_id: string, options: unknown, callback: (value: unknown) => Promise<unknown>) => { events.push(['retain', options]); return callback({ binding: { session: { prompt: async (parts: unknown, mode: string) => { events.push(['prompt', parts, mode]); return { ok: true, value: { accepted: true } } } } } }) },
      },
      uiWorkspace: { openSession: (id: string) => { events.push(['open', id]) } },
    } as unknown as AgentServices
    const result = await dispatchAgentTask(services, context, 'reviewed prompt')
    expect(events[0]).toEqual(['workspace', { path: context.projectRoot }])
    expect(events[1]).toEqual(['session', { workspaceId: 'w-1', agentPreset: 'dev-workbench' }])
    expect(events[3]).toEqual(['prompt', [{ type: 'text', text: 'reviewed prompt' }], 'queue'])
    expect(events[4]).toEqual(['open', 's-1'])
    expect(result).toMatchObject({ sessionId: 's-1', accepted: true })
  })
  it('creates the development preset session and sends its planning prompt', async () => {
    const events: unknown[] = []
    const services = {
      workspaces: { create: async (request: unknown) => { events.push(['workspace', request]); return { workspaceId: 'w-dev' } } },
      sessions: {
        create: async (request: unknown) => { events.push(['session', request]); return 's-dev' },
        using: async (_id: string, _options: unknown, callback: (value: unknown) => Promise<unknown>) => callback({ binding: { session: { prompt: async (parts: unknown, mode: string) => { events.push(['prompt', parts, mode]); return { ok: true, value: { accepted: true } } } } } }),
      },
      uiWorkspace: { openSession: (id: string) => { events.push(['open', id]) } },
    } as unknown as AgentServices
    const development = { ...context, preset: 'development-engineer' as const }
    const prompt = buildAgentPrompt(development)
    await dispatchAgentTask(services, development, prompt)
    expect(events).toEqual([
      ['workspace', { path: context.projectRoot }],
      ['session', { workspaceId: 'w-dev', agentPreset: 'development-engineer' }],
      ['prompt', [{ type: 'text', text: prompt }], 'queue'],
      ['open', 's-dev'],
    ])
    expect(prompt).toContain('dsh_dev_create_proposal')
    expect(prompt).toContain('等待用户明确同意开始开发')
  })
  it('rejects development handoff without a project root before creating a workspace', async () => {
    let created = false
    const services = { workspaces: { create: async () => { created = true; return { workspaceId: 'w' } } } } as unknown as AgentServices
    for (const projectRoot of [undefined, '', '   ']) {
      await expect(dispatchAgentTask(services, { ...context, preset: 'development-engineer', projectRoot }, 'prompt')).rejects.toThrow('需求开发需要明确项目根目录')
    }
    expect(created).toBe(false)
  })
  it('binds feedback before prompting and supplies the trusted session identity', async () => {
    const events: string[] = []
    let sent = ''
    const services = {
      workspaces: { create: async () => ({ workspaceId: 'w' }) },
      sessions: { create: async () => 's-feedback', using: async (_id: string, _options: unknown, fn: (value: unknown) => Promise<unknown>) => fn({ binding: { session: { prompt: async (parts: { text: string }[]) => { events.push('prompt'); sent = parts[0].text; return { ok: true } } } } }) },
      uiWorkspace: { openSession: () => {} },
      bindFeedbackWorkflow: async (_context: AgentContext, session: string) => { events.push('bind:' + session) },
    } as unknown as AgentServices
    await dispatchAgentTask(services, { ...context, feedbackId: 'FB-1' }, 'task')
    expect(events).toEqual(['bind:s-feedback', 'prompt'])
    expect(sent).toContain('s-feedback')
    expect(sent).toContain('dsh_dev_update_feedback_workflow')
    services.bindFeedbackWorkflow = async () => { throw new Error('binding failed') }
    events.length = 0
    await expect(dispatchAgentTask(services, { ...context, feedbackId: 'FB-1' }, 'task')).rejects.toThrow('binding failed')
    expect(events).toEqual([])
  })
  it('falls back to the workspace root when the project has no explicit root', async () => {
    const events: unknown[] = []
    const services = { workspaces: { create: async (request: unknown) => { events.push(request); return { workspaceId: 'w-1' } } }, sessions: { create: async () => 's-1', using: async (_id: string, _options: unknown, callback: (value: unknown) => Promise<unknown>) => callback({ binding: { session: { prompt: async () => ({ ok: true, value: { accepted: true } }) } } }) }, uiWorkspace: { openSession: () => {} } } as unknown as AgentServices
    await dispatchAgentTask(services, { ...context, projectRoot: undefined }, 'prompt')
    expect(events[0]).toEqual({ path: context.workspaceRoot })
  })
  it('does not claim acceptance or open a conversation after host admission fails', async () => {
    let opened = false
    const services = { workspaces: { create: async () => ({ workspaceId: 'w' }) }, sessions: { create: async () => 's', using: async (_id: string, _options: unknown, fn: (value: unknown) => Promise<unknown>) => fn({ binding: { session: { prompt: async () => ({ ok: false, error: { message: '模型不可用' } }) } } }) }, uiWorkspace: { openSession: () => { opened = true } } } as unknown as AgentServices
    await expect(dispatchAgentTask(services, context, 'prompt')).rejects.toThrow('模型不可用')
    expect(opened).toBe(false)
  })
  it('routes requirement handoffs to the requirement preset and carries mode plus existing IDs', () => {
    const prompt = buildAgentPrompt({ ...context, preset: 'requirement-engineer', moduleId: 'requirement', mode: 'create', existingRequirementIds: ['DEV_WORKBENCH-GATEWAY-001', 'DEV_WORKBENCH-REQ-006'] })
    for (const expected of ['开发工作台 · 需求任务', 'requirement', '新建需求', 'DEV_WORKBENCH-REQ-006', 'requirement-writing', 'Draft', '人工审批', '待确认']) expect(prompt).toContain(expected)
    expect(prompt).not.toContain('test-workflow')
    expect(prompt).not.toContain('正式测试由工程师在工作台手动启动')
  })
  it('carries the user intent verbatim plus module options and duplicate warnings', () => {
    const prompt = buildAgentPrompt({
      ...context, preset: 'requirement-engineer', mode: 'create', moduleId: '结算对账', moduleIsNew: true,
      intent: '希望财务在月末批量导出对账差异，并能在 3 秒内看到结果', risk: 'high',
      moduleOptions: ['网关', '需求编写', '结算对账'],
      duplicateCandidates: [{ id: 'DEV_WORKBENCH-REQ-003', title: '验收标准可观测' }],
    })
    expect(prompt).toContain('希望财务在月末批量导出对账差异，并能在 3 秒内看到结果')
    expect(prompt).toContain('用户意图（原始表述，不得改写）')
    expect(prompt).toContain('结算对账')
    expect(prompt).toContain('新建模块')
    expect(prompt).toContain('可选模块：网关、需求编写、结算对账')
    expect(prompt).toContain('疑似重复')
    expect(prompt).toContain('DEV_WORKBENCH-REQ-003')
    expect(prompt).toContain('风险级别：high')
    expect(prompt).toContain('dsh_dev_create_requirement_draft')
    expect(prompt).toContain('完整快照')
    expect(prompt).toContain('第一轮只把需求草稿')
    expect(prompt).not.toContain('测试环境：')
  })
  it('keeps the test preset prompt free of requirement-writing instructions', () => {
    const prompt = buildAgentPrompt(context)
    expect(prompt).toContain('开发工作台 · 测试任务')
    expect(prompt).not.toContain('requirement-writing')
    expect(prompt).toContain('正式测试由工程师在工作台手动启动')
  })
  it('creates the requirement preset session when a requirement task is dispatched', async () => {
    const events: unknown[] = []
    const services = {
      workspaces: { create: async () => ({ workspaceId: 'w-1' }) },
      sessions: {
        create: async (request: unknown) => { events.push(request); return 's-2' },
        using: async (_id: string, _options: unknown, callback: (value: unknown) => Promise<unknown>) => callback({ binding: { session: { prompt: async () => ({ ok: true, value: { accepted: true } }) } } }),
      },
      uiWorkspace: { openSession: () => {} },
    } as unknown as AgentServices
    await dispatchAgentTask(services, { ...context, preset: 'requirement-engineer' }, 'prompt')
    expect(events[0]).toEqual({ workspaceId: 'w-1', agentPreset: 'requirement-engineer' })
  })
  it('does not invent a project path or ID before the user and Agent agree on the brief', () => {
    const initContext: ProjectInitAgentContext = { workspaceRoot: 'C:/workspace', initId: 'init-empty', source: 'unsure', brief: '' }
    const prompt = buildProjectInitPrompt(initContext)
    expect(prompt).toContain('用户对项目的描述（原始内容）：')
    expect(prompt).toContain('先调用 dsh_dev_inspect_project_init')
    expect(prompt).not.toContain('<项目ID>')
    expect(prompt).not.toContain('用户填写的项目名称')
  })
  it('asks about genuinely missing or conflicting initialization decisions instead of requiring repeated answers', () => {
    const prompt = buildProjectInitPrompt({ workspaceRoot: 'C:/workspace', initId: 'init-ask', source: 'unsure', brief: '做个交易系统' })
    expect(prompt).toContain('冻结草稿不等于问询结束')
    expect(prompt).toContain('每轮只问 1 个关键问题')
    expect(prompt).toContain('右侧「确认并初始化」是唯一执行确认')
    expect(prompt).not.toContain('第一条需求草稿')
    expect(prompt).toContain('允许了解项目的一句话业务目标')
    expect(prompt).toContain('不要细问业务需求、生成需求或首条需求草稿')
    expect(prompt).not.toContain('第一问必须是项目目标')
  })
  it('queues initialization without opening a native conversation before the Workbench can route it', async () => {
    const opened: unknown[] = []
    const services = {
      workspaces: { create: async () => ({ workspaceId: 'w-init' }) },
      sessions: {
        create: async () => 's-init',
        using: async (_id: string, _options: unknown, callback: (value: unknown) => Promise<unknown>) =>
          callback({ binding: { session: { prompt: async () => ({ ok: true, value: { accepted: true } }) } } }),
      },
      uiWorkspace: { openSession: (id: unknown) => opened.push(id) },
    } as unknown as AgentServices
    const initContext: ProjectInitAgentContext = { workspaceRoot: 'C:/workspace', initId: 'init-1', source: 'unsure', brief: '' }
    await expect(dispatchProjectInitSession(services, initContext, 'plan')).resolves.toMatchObject({ sessionId: 's-init', accepted: true })
    expect(opened).toEqual([])
  })

  it('uses the read-only project-init preset instead of the general testing preset', async () => {
    const events: unknown[] = []
    const services = {
      workspaces: { create: async () => ({ workspaceId: 'w-init' }) },
      sessions: {
        create: async (request: unknown) => { events.push(request); return 's-init' },
        using: async (_id: string, _options: unknown, callback: (value: unknown) => Promise<unknown>) => callback({ binding: { session: { prompt: async () => ({ ok: true, value: { accepted: true } }) } } }),
      },
      uiWorkspace: { openSession: () => {} },
    } as unknown as AgentServices
    const initContext: ProjectInitAgentContext = { workspaceRoot: 'C:/workspace', initId: 'init-1', source: 'unsure', brief: '先沟通项目目标' }
    await dispatchProjectInitSession(services, initContext, '只读初始化提示词')
    expect(events[0]).toEqual({ workspaceId: 'w-init', agentPreset: 'project-init' })
    expect(events[0]).not.toEqual({ workspaceId: 'w-init', agentPreset: 'dev-workbench' })
  })
})

describe('development handoff labels (F14)', () => {
  it('labels development work as 交给开发 Agent and hides the environment field', () => {
    const dev = { ...context, preset: 'development-engineer', requirementIds: ['REQ-1'], env: '' } as AgentContext
    expect(taskLabels(dev).title).toBe('交给开发 Agent')
    expect(taskLabels(dev).chip).toBe('需求开发')
    expect(showsEnvironment(dev)).toBe(false)
  })
  it('keeps the environment field for test/execution handoffs', () => {
    expect(showsEnvironment({ ...context, preset: 'dev-workbench', env: 'test' } as AgentContext)).toBe(true)
    expect(showsEnvironment({ ...context, productDoc: {} as never } as AgentContext)).toBe(false)
  })
})

describe('version plan handoff labels', () => {
  it('labels a reviewed plan handoff as updating test scripts instead of the generic test agent', () => {
    const labels = taskLabels({ ...context, planId: 'plan-1' } as AgentContext)
    expect(labels.title).toBe('更新测试脚本')
    expect(labels.chip).toBe('更新测试脚本')
    expect(labels.subtitle).toContain('已审阅的版本测试计划')
  })
})
