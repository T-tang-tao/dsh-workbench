import type { Context } from '@deepseek-ai/cordis'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import { AUDIT_READ } from './technical-audit.ts'
import type { CreateTicketInput, ReportInput, ReviewInput } from '../shared/api.ts'
import { callerSessionId, withCallerSession } from './call-session.ts'
import type { FunctionalCaseDraftRequest, ProductDocDraftRequest, RequirementIndexDraftRequest } from '../../shared/ports.ts'
import type { SuperagentService, TicketControlOp } from './service.ts'
import { resolveWorkflowRoute } from './workflow-route.ts'
import { TEST_ASSET_TOOL, type TestAssetToolRequest } from './test-development.ts'

const safe = <T>(value: T): unknown => JSON.parse(JSON.stringify(value ?? null))

const textOutput = {
  schema: { type: 'object', additionalProperties: true } as JsonSchemaNode,
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
}

export function registerTools(ctx: Context, service: SuperagentService): () => void {
  const disposers: (() => void)[] = []
  disposers.push(ctx.tools.register({
    name:'dsh_dev_functional_case_draft',
    description:'Design pending functional cases for the exact linked Draft requirement. Read the declared CSV revision with action=read, then action=write with that expectedRevision and one bounded batch of cases. Cover all source acceptanceCriteriaIds. No path, overwrite, execution, review, automation binding or activation. Each case uses caseId, title, priority, suite (functional/manual/evidence), preconditions, steps, expected and acceptanceCriteriaIds.',
    parameters:{
      type:'object',additionalProperties:false,
      required:['projectId','moduleId','requirementId','requirementVersionId','action'],
      properties:{
        projectId:{type:'string'},moduleId:{type:'string'},requirementId:{type:'string'},requirementVersionId:{type:'string'},
        action:{type:'string',enum:['read','write']},expectedRevision:{type:'string'},
        cases:{type:'array',items:{type:'object',additionalProperties:false,
          required:['caseId','title','priority','suite','preconditions','steps','expected','acceptanceCriteriaIds'],
          properties:{caseId:{type:'string'},title:{type:'string'},priority:{type:'string',enum:['P0','P1','P2']},
            suite:{type:'string',enum:['functional','manual','evidence']},preconditions:{type:'string'},steps:{type:'string'},
            expected:{type:'string'},acceptanceCriteriaIds:{type:'array',items:{type:'string'}}}}}
      },
    },
    output:textOutput,
    async execute(args,exec){
      const sessionId=exec.agent?.id
      if(!sessionId)throw new Error('Functional case draft requires a live scoped Worker session')
      return safe(await service.scopedFunctionalCaseDraft(args as unknown as FunctionalCaseDraftRequest & {projectId:string},sessionId))
    },
  }))
  disposers.push(ctx.tools.register({
    name: 'dsh_dev_create_requirement_index_draft',
    description: 'Create one missing canonical module README or root module index from the exact linked Draft requirement and matching product document. Create module-readme first; module-index requires that README. No body, arbitrary path, overwrite, approval or activation. Host generates exact source projection.',
    parameters: {
      type: 'object', additionalProperties: false,
      required: ['projectId','moduleId','requirementId','requirementVersionId','expectedRevision','kind'],
      properties: {
        projectId: { type: 'string' }, moduleId: { type: 'string' }, requirementId: { type: 'string' },
        requirementVersionId: { type: 'string' }, expectedRevision: { type: 'string', enum: ['missing'] },
        kind: { type: 'string', enum: ['module-readme','module-index'] },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('Requirement index writer needs a live scoped Worker session')
      return safe(await service.scopedRequirementIndexDraft(args as unknown as RequirementIndexDraftRequest & { projectId: string }, sessionId))
    },
  }))
  disposers.push(ctx.tools.register({
    name: 'dsh_dev_create_product_doc_draft',
    description: 'Create one missing canonical product document for the current exact linked draft requirement. Supply Markdown body (12 product-document chapters, no frontmatter), exact module/requirement/version IDs, expectedRevision=missing. Product metadata and target path are derived by Host. No overwrite, approval, activation or arbitrary paths.',
    parameters: {
      type: 'object', additionalProperties: false,
      required: ['projectId','moduleId','requirementId','requirementVersionId','expectedRevision','body'],
      properties: {
        projectId: { type: 'string' }, moduleId: { type: 'string' }, requirementId: { type: 'string' },
        requirementVersionId: { type: 'string' }, expectedRevision: { type: 'string', enum: ['missing'] },
        body: { type: 'string' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('Product document writer needs a live scoped Worker session')
      return safe(await service.scopedProductDocDraft(args as unknown as ProductDocDraftRequest & { projectId: string }, sessionId))
    },
  }))

  disposers.push(ctx.tools.register({
    name: TEST_ASSET_TOOL,
    description: '测试开发可读取或保存本项目声明目录里的 pytest 脚本和数据。读写需指定 kind 和相对 path；保存需上次读取的 revision（新文件为 missing）。独立审核可用 review 查看本步骤待审资产及 artifactRevision，或用 read 读取所列文件。不会运行测试。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['read', 'write', 'review'] },
        kind: { type: 'string', enum: ['script', 'data'] },
        path: { type: 'string' },
        text: { type: 'string' },
        expectedRevision: { type: 'string' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('测试资产工具必须来自已授权的执行会话')
      return safe(await service.scopedTestAsset(args as unknown as TestAssetToolRequest, sessionId))
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_draft',
    description: '主控 Agent 工具：整理研发方案，不直接建单。已绑定 Work 时会将草稿、流程与验收条件送到 SuperAgent 看板，由用户在页面确认；有阻塞时在页面提示。普通对话只返回预览，不渲染卡片。不要让已绑定 Work 的用户通过聊天回复「通过」来绕开页面。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['projectId', 'title', 'goal'],
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        goal: { type: 'string' },
        kind: { type: 'string' },
        workflowRisk: { type: 'string', enum: ['low', 'medium', 'high'], description: '由用户明确确认的流程风险；高风险小修/功能预览完整流程升级。不要从关键词猜测。' },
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
        plan: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'instruction'], properties: { id: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string' }, agentId: { type: 'string' }, instruction: { type: 'string' }, role: { type: 'string', enum: ['execute', 'review', 'test', 'deliver'] }, reviewTarget: { type: 'string', enum: ['requirement', 'code', 'integration'], description: '审核目标；交付汇总请选择 integration。' }, engineeringMode: { type: 'string', enum: ['standard', 'deep'], description: '仅对已确认计划中的开发执行步骤选择；默认 standard，不增加权限或开启审计。' }, dependsOn: { type: 'array', items: { type: 'string' } } } } },
        agentId: { type: 'string' },
        dependsOn: { type: 'array', items: { type: 'string' }, description: '拟议的同项目前置 Ticket ID；不同于 plan[].dependsOn。' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'] },
        autonomy: { type: 'string', enum: ['manual', 'confirm', 'auto'] },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const draft = (args ?? {}) as Record<string, unknown>
      const { kind, stages, workflowRisk } = draft as Pick<CreateTicketInput, 'kind' | 'stages' | 'workflowRisk'>
      const sessionId = exec.agent?.id
      const preview = sessionId ? await withCallerSession(sessionId, () =>
        service.previewWorkTicketComposition(draft as unknown as CreateTicketInput, sessionId)) : undefined
      return safe({
        ...draft, draft: true,
        workflowRoute: preview?.route ?? resolveWorkflowRoute(kind, stages, workflowRisk),
        ...(preview ? { scenarioPreview: preview } : {}),
      })
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_submit',
    description: '主控 Agent 专用：把已经确认执行的研发目标提交为 Ticket。必须显式提供 projectId；kind 默认 requirement（全链路 analysis→requirements→design→development→testing→delivery），bug 为分析→开发→测试→交付，analysis 只做分析。已有需求/方案可用 origin 续接，后端会导入历史阶段。只有用户明确要求立即建单/执行时才用；一般需求先查重、提问澄清，把需求草稿写在对话正文里，等用户确认后再落库或建单。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['projectId', 'title', 'goal', 'requestId'],
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        goal: { type: 'string' },
        kind: { type: 'string' },
        workflowRisk: { type: 'string', enum: ['low', 'medium', 'high'], description: '仅提交用户确认的流程风险和计划；高风险小修/功能不能提交缩短阶段。' },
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
        plan: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'instruction'], properties: { id: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string' }, agentId: { type: 'string' }, instruction: { type: 'string' }, role: { type: 'string', enum: ['execute', 'review', 'test', 'deliver'] }, reviewTarget: { type: 'string', enum: ['requirement', 'code', 'integration'], description: '审核目标；交付汇总请选择 integration。' }, engineeringMode: { type: 'string', enum: ['standard', 'deep'], description: '仅对已确认计划中的开发执行步骤选择；默认 standard，不增加权限或开启审计。' }, dependsOn: { type: 'array', items: { type: 'string' } } } } },
        agentId: { type: 'string' },
        dependsOn: { type: 'array', items: { type: 'string' }, description: '用户已确认的同项目前置 Ticket ID；全部完成才可派发。不同于 plan[].dependsOn。' },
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
    async execute(args, exec) {
      const input = args as { ticketId?: string; projectId?: string }
      const caller = exec.agent?.id
      return safe(input.ticketId
        ? await service.ticket(input.ticketId, caller)
        : { tickets: await service.tickets(input.projectId, caller) })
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
    name: AUDIT_READ,
    description: '仅技术审计 Worker：读取用户确认范围内的 UTF-8 文件，返回用于审计汇报的内容与证据定位。',
    parameters: { type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string' } } },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('审计读取必须来自 Agent Session')
      return withCallerSession(sessionId, async () => safe(await service.readTechnicalAuditFile((args as { path: string }).path, sessionId)))
    },
  }))

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_report',
    description: 'Worker 专用：提交执行汇报。state=progress 记录进度；ready 表示完成并进入验收；blocked/failed 表示无法继续。ready 必须为每个验收项提供证据，否则 Eval 判 INCOMPLETE。仅阻塞交付的问题放 unresolved；非阻塞残余风险（未验证假设、技术债、降级边界等）放 residualRisks，明确无残余风险可传空数组 []。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'state', 'summary', 'requestId'],
      properties: {
        ticketId: { type: 'string' },
        state: { type: 'string', enum: ['progress', 'ready', 'blocked', 'failed', 'dropped'] },
        summary: { type: 'string' },
        evidence: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['acId', 'kind', 'locator'], properties: { acId: { type: 'string' }, kind: { type: 'string' }, locator: { type: 'string' }, note: { type: 'string' } } } },
        engineeringReport: {
          type: 'object', additionalProperties: false,
          description: '仅显式 deep 开发步骤填写。必须引用 evidence 中本次可核验的文件、commit:<SHA> 或 run:<ID>；标准开发或 Reviewer 不填。',
          required: ['scope', 'findings', 'tradeoffs', 'remainingRisks', 'evidenceLocators', 'performance'],
          properties: {
            scope: { type: 'string' }, findings: { type: 'array', items: { type: 'string' } },
            tradeoffs: { type: 'string' }, remainingRisks: { type: 'string' },
            evidenceLocators: { type: 'array', items: { type: 'string' } },
            performance: {
              type: 'object', additionalProperties: false, required: ['status'],
              properties: {
                status: { type: 'string', enum: ['not-applicable', 'not-measured', 'measured'] },
                reason: { type: 'string', description: '未测或不适用时必填' },
                unit: { type: 'string' }, environment: { type: 'string' },
                baseline: { type: 'number' }, candidate: { type: 'number' },
                baselineRun: { type: 'string' }, candidateRun: { type: 'string' },
              },
            },
          },
        },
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
              requirementVersionId: { type: 'string', minLength: 1, maxLength: 160 },
              path: { type: 'string' },
            },
          },
        },
        unresolved: { type: 'array', items: { type: 'string' } },
        residualRisks: {
          type: 'array',
          maxItems: 24,
          description: '可选，非阻塞残余风险列表；与 unresolved 互斥。传入 [] 表示明确声明无残余风险；省略表示未声明。',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'statement', 'impact'],
            properties: {
              id: { type: 'string', minLength: 1, maxLength: 64 },
              statement: { type: 'string', minLength: 1, maxLength: 500 },
              impact: { type: 'string', minLength: 1, maxLength: 500 },
              mitigation: { type: 'string', minLength: 1, maxLength: 500 },
              severity: { type: 'string', enum: ['low', 'medium', 'high'] },
            },
          },
        },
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
    name: 'dsh_superagent_review',
    description: '审核 Agent 专用：提交结构化审核记录。targetKind=requirement 时 artifactId 必须是本次交付的需求资产；targetKind=code 时必须提供 commit（当前 HEAD）与 base（对比基线）；targetKind=integration 是交付前汇总审核，必须覆盖全部 AC（coverage），Git 使用 commit，无 Git 使用 Host 派发的 artifactRevision 且不传 commit。result=PASS 才能放行；发现 BLOCKER/CRITICAL/MAJOR 问题必须给 NEEDS_FIX。审核 Agent 不能修改被审内容。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'targetKind', 'result', 'summary'],
      properties: {
        ticketId: { type: 'string' },
        targetKind: { type: 'string', enum: ['requirement', 'code', 'integration'] },
        result: { type: 'string', enum: ['PASS', 'NEEDS_FIX', 'BLOCKED'] },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['severity', 'category', 'problem'],
            properties: {
              id: { type: 'string' },
              severity: { type: 'string', enum: ['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'INFO'] },
              category: { type: 'string', enum: ['FUNCTIONAL', 'ARCHITECTURE', 'QUALITY', 'SECURITY', 'TEST', 'MAINTAINABILITY'] },
              file: { type: 'string' },
              line: { type: 'number' },
              problem: { type: 'string' },
              impact: { type: 'string' },
              suggestion: { type: 'string' },
            },
          },
        },
        checks: {
          type: 'object',
          additionalProperties: false,
          properties: {
            requirement_match: { type: 'string', enum: ['PASS', 'FAIL', 'UNKNOWN'] },
            architecture_match: { type: 'string', enum: ['PASS', 'FAIL', 'UNKNOWN'] },
            security: { type: 'string', enum: ['PASS', 'FAIL', 'UNKNOWN'] },
            test_quality: { type: 'string', enum: ['PASS', 'FAIL', 'UNKNOWN'] },
          },
        },
        commit: { type: 'string' },
        base: { type: 'string' },
        artifactKind: { type: 'string' },
        artifactId: { type: 'string' },
        artifactRevision: { type: 'string' },
        coverage: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['acId', 'status'],
            properties: {
              acId: { type: 'string' },
              status: { type: 'string', enum: ['covered', 'partial', 'uncovered'] },
              note: { type: 'string' },
            },
          },
        },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (!sessionId) throw new Error('审核必须来自 Agent Session')
      return withCallerSession(sessionId, async () => safe(await service.submitReview(args as unknown as ReviewInput, String(sessionId))))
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
    name: 'dsh_superagent_git',
    description: 'Worker 专用：执行完整 Git 开发流程。status（查看仓库/分支）→ log（最近提交）→ diff（相对基线的改动）→ fetch（获取远端引用）→ branch（创建或切换到本 Ticket 的任务分支 sa/<ticketId>）→ pull（快进同步基线）→ 修改代码 → commit（提交）→ review（生成相对基线的 diff 与 review 记录）→ rebase（把任务分支变基到基线，已推送分支拒绝）→ push（推送任务分支，必须人工审批）→ merge（合并回基线分支，必须人工审批）。禁止用 shell 直接执行 git 写命令；push/merge 返回 approval_required 时先 report state=blocked，等人工审批通过后重试。不做部署。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'op'],
      properties: {
        ticketId: { type: 'string' },
        op: { type: 'string', enum: ['status', 'log', 'diff', 'fetch', 'pull', 'branch', 'commit', 'review', 'rebase', 'push', 'pr', 'pr-status', 'pr-merge', 'merge'] },
        message: { type: 'string', description: 'commit 的提交信息' },
        paths: { type: 'array', items: { type: 'string' }, description: 'commit 时只提交这些路径；省略则提交全部改动' },
        base: { type: 'string', description: '基线分支；省略时自动探测 origin/HEAD、main 或 master' },
        remote: { type: 'string', description: '远端名称，默认 origin；push 与 PR 环节当前只允许 origin' },
        limit: { type: 'number', description: 'log 返回的提交条数，默认 10，最大 50' },
        number: { type: 'number', description: 'pr-status / pr-merge 的 PR 编号；省略时用本 Ticket 记录的 PR' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const input = args as { ticketId: string; op: string; message?: string; paths?: string[]; base?: string; remote?: string; limit?: number; number?: number }
      const sessionId = String(exec.agent?.id ?? '')
      if (!sessionId) throw new Error('Git 操作必须来自 Worker Session')
      return withCallerSession(sessionId, async () => safe(await service.git(
        input.ticketId,
        input.op,
        { message: input.message, paths: input.paths, base: input.base, remote: input.remote, limit: input.limit, number: input.number },
        sessionId,
      )))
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

  disposers.push(ctx.tools.register({
    name: 'dsh_superagent_ticket',
    description: '主控 Agent 专用：改变 Ticket 状态。op=start 启动 READY 任务（派发 Worker，槽位满则排队）；pause 暂停执行中的任务并中断当前会话；resume 把 PAUSED 回 READY（还需 start 才会执行）；retry 重试 BLOCKED/REVIEW；cancel 取消任意未结束任务并落终态；fail 标记失败。cancel/fail 必须在 reason 里说明理由，两者都不可恢复。验收通过不在此工具：仍由人在页面确认。每次操作追加一条 ticket.control 事件。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'op'],
      properties: {
        ticketId: { type: 'string' },
        op: { type: 'string', enum: ['start', 'pause', 'resume', 'retry', 'cancel', 'fail'] },
        reason: { type: 'string', description: '操作理由；op=cancel/fail 必填，写进事件与阻塞原因' },
        mode: { type: 'string', enum: ['new-session', 'reassign', 'resume'], description: 'op=retry 的重试方式，默认 new-session' },
      },
    },
    output: textOutput,
    async execute(args, exec) {
      const input = args as { ticketId: string; op: TicketControlOp; reason?: string; mode?: 'new-session' | 'reassign' | 'resume' }
      const sessionId = String(exec.agent?.id ?? '')
      if (!sessionId) throw new Error('Ticket 状态操作必须来自 Agent Session')
      return withCallerSession(sessionId, async () => safe(await service.controlTicket(input.ticketId, input.op, { reason: input.reason, mode: input.mode }, sessionId)))
    },
  }))

  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}
