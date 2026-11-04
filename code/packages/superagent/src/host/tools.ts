import type { Context } from '@deepseek-ai/cordis'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import type { CreateTicketInput, ReportInput } from '../shared/api.ts'
import { callerSessionId, withCallerSession } from './call-session.ts'
import type { SuperagentService } from './service.ts'

const safe = <T>(value: T): unknown => JSON.parse(JSON.stringify(value ?? null))

const textOutput = {
  schema: { type: 'object', additionalProperties: true } as JsonSchemaNode,
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
}

export function registerTools(ctx: Context, service: SuperagentService): () => void {
  const disposers: (() => void)[] = []

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_draft',
    description: '主控 Agent 专用：当用户表达了一个研发需求、但还没确认执行时，先用这个工具生成任务草稿。它不创建 Ticket、不写入存储；客户端会在对话中显示一张可编辑的任务卡，用户点「交给 Agent 执行」后才会建单并启动。只有用户明确说“直接建单/马上执行”时才改用 dsh_superagent_submit。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['projectId', 'title', 'goal'],
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        goal: { type: 'string' },
        kind: { type: 'string' },
        stages: { type: 'array', items: { type: 'string', enum: ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'] } },
        origin: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'id', 'title'],
          properties: {
            kind: { type: 'string', enum: ['requirement', 'proposal', 'feedback', 'defect', 'document', 'ticket', 'text'] },
            id: { type: 'string' },
            title: { type: 'string' },
            moduleId: { type: 'string' },
            revision: { type: 'string' },
            updatedAt: { type: 'string' },
            summary: { type: 'string' },
          },
        },
        acceptance: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text'], properties: { acId: { type: 'string' }, text: { type: 'string' } } } },
        plan: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'instruction'], properties: { id: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string' }, agentId: { type: 'string' }, instruction: { type: 'string' } } } },
        agentId: { type: 'string' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'] },
        autonomy: { type: 'string', enum: ['manual', 'confirm', 'auto'] },
      },
    },
    output: textOutput,
    async execute(args) {
      const draft = (args ?? {}) as Record<string, unknown>
      return safe({ draft: true, ...draft })
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_submit',
    description: '主控 Agent 专用：把已经确认执行的研发目标提交为 Ticket。必须显式提供 projectId；kind 默认 requirement（全链路 analysis→requirements→design→development→testing→delivery），bug 为分析→开发→测试→交付，analysis 只做分析。已有需求/方案可用 origin 续接，后端会导入历史阶段。只有用户明确要求立即建单/执行时才用；一般需求先用 dsh_superagent_draft 让用户确认。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['projectId', 'title', 'goal', 'requestId'],
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        goal: { type: 'string' },
        kind: { type: 'string' },
        stages: { type: 'array', items: { type: 'string', enum: ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'] } },
        origin: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'id', 'title'],
          properties: {
            kind: { type: 'string', enum: ['requirement', 'proposal', 'feedback', 'defect', 'document', 'ticket', 'text'] },
            id: { type: 'string' },
            title: { type: 'string' },
            moduleId: { type: 'string' },
            revision: { type: 'string' },
            updatedAt: { type: 'string' },
            summary: { type: 'string' },
          },
        },
        acceptance: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text'], properties: { acId: { type: 'string' }, text: { type: 'string' } } } },
        plan: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'instruction'], properties: { id: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string' }, agentId: { type: 'string' }, instruction: { type: 'string' } } } },
        agentId: { type: 'string' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'] },
        autonomy: { type: 'string', enum: ['manual', 'confirm', 'auto'] },
        requestId: { type: 'string' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const input = args as unknown as CreateTicketInput
      return withCallerSession(exec.agent?.id, async () => safe(await service.createTicket(input, exec.agent?.id ?? 'agent')))
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_read',
    description: '读取 SuperAgent Ticket：提供 ticketId 返回详情（计划、验收、Assignment、Session、汇报、Eval、审批、事件），不提供则返回 Ticket 列表。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { ticketId: { type: 'string' }, projectId: { type: 'string' } },
    },
    output: textOutput,
    async execute(args) {
      const input = args as { ticketId?: string; projectId?: string }
      return safe(input.ticketId ? await service.ticket(input.ticketId) : { tickets: await service.tickets(input.projectId) })
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_agents',
    description: '主控 Agent 专用：列出已注册的专业 Agent、能力标签与可分配状态。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: textOutput,
    async execute() {
      return safe({ agents: service.agents() })
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_report',
    description: 'Worker 专用：提交执行汇报。state=progress 记录进度；ready 表示完成并进入验收；blocked/failed 表示无法继续。ready 必须为每个验收项提供证据，否则 Eval 判 INCOMPLETE。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'state', 'summary', 'requestId'],
      properties: {
        ticketId: { type: 'string' },
        state: { type: 'string', enum: ['progress', 'ready', 'blocked', 'failed', 'dropped'] },
        summary: { type: 'string' },
        evidence: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['acId', 'kind', 'locator'], properties: { acId: { type: 'string' }, kind: { type: 'string' }, locator: { type: 'string' }, note: { type: 'string' } } } },
        deliverables: { type: 'array', items: { type: 'string' } },
        artifacts: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'id', 'title'],
            properties: {
              kind: { type: 'string', enum: ['requirement', 'proposal', 'run', 'document', 'feedback', 'defect', 'ticket', 'text'] },
              id: { type: 'string' },
              title: { type: 'string' },
              moduleId: { type: 'string' },
              path: { type: 'string' },
            },
          },
        },
        unresolved: { type: 'array', items: { type: 'string' } },
        humanAction: { type: 'string' },
        requestId: { type: 'string' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('汇报必须来自 Agent Session')
      return withCallerSession(sessionId, async () => safe(await service.report(args as unknown as ReportInput, String(sessionId))))
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_deliverable',
    description: 'Worker 专用：登记一份交付物（文件路径或产物名），供验收页与 Workbench 关联。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'name', 'kind'],
      properties: { ticketId: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' }, path: { type: 'string' } },
    },
    output: textOutput,
    async execute(args, exec) {
      const input = args as { ticketId: string; name: string; kind: string; path?: string }
      const sessionId = String(exec.agent?.id ?? '')
      if (!sessionId) throw new Error('交付物必须来自 Worker Session')
      return safe(await service.addDeliverable(input.ticketId, input.name, input.kind, input.path, sessionId))
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_decide',
    description: '主控 Agent 专用：读取最近一次 Eval 并给出验收建议；不直接修改 Ticket 状态，最终验收由人工在页面确认。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId'],
      properties: { ticketId: { type: 'string' }, note: { type: 'string' } },
    },
    output: textOutput,
    async execute(args) {
      const input = args as { ticketId: string; note?: string }
      return safe(await service.advise(input.ticketId))
    },
  }))

  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}
