import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  acceptanceContractBlock,
  allCheckNames,
  assertNoDuplicateBlocks,
  buildWorkerPrompt,
  dedupeInstruction,
  describePromptBudget,
  DYNAMIC_SUMMARY_LIMIT,
  formatPriorBlock,
  ORCHESTRATOR_PROMPT,
  PROMPT_BUDGETS,
  rolePrompt,
  stageCheckContracts,
  STAGE_CHECKS,
  STAGE_INSTRUCTIONS,
  summarizeDynamic,
  type WorkerPromptFacts,
} from '../../src/superagent/host/prompts.ts'
import { CHECK_CONTRACTS } from '../../src/superagent/host/eval.ts'
import type { ReportRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const source = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8')
const STAGES = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'] as const

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis',
  sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'analysis',
  stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }],
  plan: [{ id: 's1', title: 'x', stage: 'analysis', agentId: 'agent-product', instruction: 'i' }],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  ...over,
})

const facts = (over: Partial<WorkerPromptFacts> = {}): WorkerPromptFacts => ({
  ticket: ticket(),
  agentName: 'Product',
  permission: 'workspace-write',
  instruction: 'i',
  stagePlan: '- [PENDING] x',
  origin: '来源：用户对话',
  imported: '- 无（从当前任务开始）',
  prior: '- 无',
  reviewBlock: '',
  repairBlock: '',
  teamRules: '',
  ...over,
})

describe('acceptance contract is derived from eval.ts', () => {
  it('declares every check name that eval.ts emits, exactly once', () => {
    const emitted = new Set([...source('../../src/superagent/host/eval.ts').matchAll(/add\('([a-z-]+)'/g)].map(match => match[1]))
    const declared = allCheckNames()
    expect(new Set(declared).size).toBe(declared.length)
    expect([...declared].sort()).toEqual([...emitted].sort())
    expect(declared.length).toBe(21)
    for (const item of CHECK_CONTRACTS) {
      expect(item.rule.length).toBeGreaterThanOrEqual(10)
      expect(item.rule.length).toBeLessThanOrEqual(160)
    }
  })

  it('keeps the stage mapping above the whole catalog, with every stage non-empty', () => {
    const union = new Set(STAGES.flatMap(stage => STAGE_CHECKS[stage]))
    expect([...union].sort()).toEqual(allCheckNames().sort())
    for (const stage of STAGES) {
      expect(STAGE_CHECKS[stage].length).toBeGreaterThan(0)
      expect(new Set(STAGE_CHECKS[stage]).size).toBe(STAGE_CHECKS[stage].length)
      expect(stageCheckContracts(stage).length).toBe(STAGE_CHECKS[stage].length)
    }
  })

  it('lists only the current stage checks in the dispatch prompt', () => {
    const analysis = buildWorkerPrompt(facts())
    const delivery = buildWorkerPrompt(facts({
      ticket: ticket({ stage: 'delivery', stages: [{ name: 'delivery', status: 'RUNNING' }] }),
    }))
    for (const item of stageCheckContracts('analysis')) {
      expect(analysis).toContain(`${item.name}：`)
      expect(analysis).toContain(item.rule)
    }
    expect(analysis).not.toContain('code-review：')
    expect(analysis).not.toContain('integration-coverage：')
    for (const item of stageCheckContracts('delivery')) expect(delivery).toContain(`${item.name}：`)
    expect(delivery).not.toContain('code-review-commit：')
    expect(delivery).toContain('stage-sequence：')
    expect(acceptanceContractBlock('delivery')).toContain('integration-commit：')
    expect(acceptanceContractBlock('delivery')).toContain('仅当策略要求交付汇总审核')
    expect(acceptanceContractBlock('delivery')).not.toContain('formal-test')
    for (const stage of ['development', 'testing'] as const) {
      const block = acceptanceContractBlock(stage)
      expect(block).toContain('formal-test：')
      expect(block).toContain('run:<taskId>')
      expect(block).toContain('code-review-commit：')
      expect(block).toContain('当前仓库 HEAD')
      expect(block).not.toContain('integration-coverage：')
    }
    expect(acceptanceContractBlock('development')).not.toContain('deep-engineering-evidence：')
    expect(acceptanceContractBlock('development', true)).toContain('deep-engineering-evidence：')
    expect(acceptanceContractBlock('requirements')).toContain('requirement-review：')
    expect(acceptanceContractBlock('requirements')).not.toContain('code-review：')
    for (const stage of STAGES) {
      expect(acceptanceContractBlock(stage)).toContain('residual-risk-declared：')
    }
    for (const stage of ['requirements', 'development', 'testing', 'delivery'] as const) {
      expect(acceptanceContractBlock(stage)).toContain('reviewer-distinct：')
    }
    expect(acceptanceContractBlock('analysis')).not.toContain('reviewer-distinct：')
    expect(acceptanceContractBlock('design')).not.toContain('reviewer-distinct：')
  })

  it('states the real preconditions of the session and review checks', () => {
    const rules = new Map(CHECK_CONTRACTS.map(item => [item.name, item.rule]))
    expect(rules.get('session')).toContain('记录缺失时不判失败')
    for (const name of ['requirement-review', 'code-review', 'code-review-commit', 'integration-review', 'integration-coverage', 'integration-commit']) {
      expect(rules.get(name)).toContain('仅当策略要求')
    }
    const text = source('../../src/superagent/host/eval.ts')
    expect(text).toContain('const sessionOk = !input.session ||')
    for (const target of ['requirement', 'code', 'integration']) {
      expect(text).toContain(`if (requiredReviews.includes('${target}'))`)
    }
  })

  it('keeps the contract text out of prompts.ts: no check name is hardcoded there', () => {
    const text = source('../../src/superagent/host/prompts.ts')
    const hardcoded = allCheckNames().filter(name => text.includes(`'${name}'`) || text.includes(`：${name}`))
    expect(hardcoded).toEqual([])
    expect(text).not.toMatch(/report-ready|acceptance-evidence/)
    for (const item of CHECK_CONTRACTS) expect(text).not.toContain(item.rule)
  })
})

describe('prompt budgets are constants, not conventions', () => {
  it('keeps every stage rule inside its budget and reports the values', () => {
    for (const stage of STAGES) {
      const actual = STAGE_INSTRUCTIONS[stage].length
      expect(actual).toBeLessThanOrEqual(PROMPT_BUDGETS.stageRule)
      const line = describePromptBudget(`stageRule.${stage}`, actual, PROMPT_BUDGETS.stageRule)
      expect(line).toContain(`stageRule.${stage}：`)
      expect(line).toContain(`${actual}/${PROMPT_BUDGETS.stageRule} 字符`)
      expect(line).toContain('（上限内）')
    }
  })

  it('keeps Draft registration separate from later reviewed documents and cases', () => {
    expect(ORCHESTRATOR_PROMPT).toContain('需求 Draft 登记与后续产品文档、功能用例分开排程')
    expect(ORCHESTRATOR_PROMPT).not.toContain('自己写到 requirements.yaml')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('已有 Draft 先读取并核对版本，不重复创建')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('不得把待后续审批的产品文档和功能用例当作本步骤落盘门槛')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('已确认计划冲突时报告 blocked')
    expect(STAGE_INSTRUCTIONS.requirements).not.toContain('隔离目录内的正文、产品文档和用例列入 deliverables')
    const skill=readFileSync(new URL('../../skills/requirement-writing/SKILL.md', import.meta.url), 'utf8')
    expect(skill).toContain('工作台 Worker 只通过需求 Draft 版本工具登记')
  })

  it('directs strict requirement workers to the bound project and explicit revision shape', () => {
    expect(STAGE_INSTRUCTIONS.requirements).toContain('changes')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('baseVersionId')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('dsh_dev_get_workspace')
    expect(STAGE_INSTRUCTIONS.requirements).toContain('dsh_dev_get_feedback_workflow')
  })

  it('keeps the orchestrator prompt inside its budget', () => {
    const line = describePromptBudget('orchestrator', ORCHESTRATOR_PROMPT.length, PROMPT_BUDGETS.orchestrator)
    expect(line).toContain(`orchestrator：${ORCHESTRATOR_PROMPT.length}/${PROMPT_BUDGETS.orchestrator} 字符`)
    expect(line).toContain('（上限内）')
  })

  it('keeps the prior-report block inside its budget and only keeps the latest report', () => {
    const reports: ReportRecord[] = [1, 2, 3].map(index => ({
      reportId: `r${index}`, ticketId: 'SA-1', assignmentId: 'a', sessionId: 's', state: 'ready',
      summary: `第${index}轮汇报`.padEnd(1200, '长'),
      evidence: [{ acId: 'AC-1', kind: 'file', locator: `src/f${index}.ts`, note: `第${index}轮证据` }],
      deliverables: [], unresolved: [], requestId: `q${index}`, createdAt: `2026-11-0${index}T00:00:00.000Z`,
    }))
    const block = formatPriorBlock(reports, [{ acId: 'AC-1' }])
    expect(block.length).toBeLessThanOrEqual(PROMPT_BUDGETS.priorReport)
    expect(block).toContain('第3轮汇报')
    expect(block).not.toContain('第1轮汇报')
    expect(block).toContain('AC-1：file src/f3.ts（第3轮证据）')
    expect(formatPriorBlock([], [{ acId: 'AC-1' }])).toBe('- 无')
  })

  it('keeps a realistic dispatch prompt inside its budget and reports the size', () => {
    const longGoal = `把用户已确认的需求落成 draft 资产。${Array.from({ length: 40 }, (_, index) => `第 ${index} 点：先查重再落盘，读数后核对编号归属与八段要点。`).join('')}`
    const text = buildWorkerPrompt(facts({
      ticket: ticket({
        stage: 'requirements',
        goal: longGoal,
        stages: [{ name: 'analysis', status: 'PASSED' }, { name: 'requirements', status: 'RUNNING' }],
        acceptance: Array.from({ length: 6 }, (_, index) => ({ acId: `AC-00${index + 1}`, text: `验收标准第 ${index + 1} 条`, status: 'pending' })),
      }),
      instruction: '把目标写成 draft 需求并跑机检。',
      prior: formatPriorBlock([{
        reportId: 'r1', ticketId: 'SA-1', assignmentId: 'a', sessionId: 's', state: 'ready', summary: '上一轮汇报'.padEnd(2400, '长'),
        evidence: [], deliverables: [], unresolved: [], requestId: 'q1', createdAt: '2026-11-09T00:00:00.000Z',
      }], []),
    }))
    expect(text.length).toBeLessThanOrEqual(PROMPT_BUDGETS.dispatch)
    const line = describePromptBudget('派发提示', text.length, PROMPT_BUDGETS.dispatch)
    expect(line).toContain('派发提示：')
    expect(line).toContain(`${text.length}/${PROMPT_BUDGETS.dispatch} 字符`)
    expect(line).toContain('（上限内）')
  })
})

describe('duplicate bodies appear once', () => {
  const body = [
    '编号与归属：建议 ID 沿用模块现有最大序号加一，落库前先读台账确认没有被占用。',
    '标题与模块：标题写成一句话结论，模块目录必须与需求所属模块一致，不能跨模块落盘。',
    '优先级与风险：按影响面定 P0/P1/P2，风险写成会被什么放大的判断依据，不写空话。',
    '八段正文要点：背景与问题、目标与非目标、用户与场景、行为规则、验收标准、边界与异常、非功能、依赖风险与待确认。',
    '约束：不修改 active 需求正文与 AC；产品文档补该需求的功能条目并标来源需求；功能用例至少覆盖每条 AC 各一条。',
  ].join('')

  it('drops the instruction when it repeats the goal verbatim', () => {
    const text = buildWorkerPrompt(facts({
      ticket: ticket({ goal: `目标正文：${body}` }),
      instruction: `目标正文：${body}`,
    }))
    expect(text.split(body.trim()).length - 1).toBe(1)
    expect(text).toContain('本阶段指令：未单独给出')
    expect(dedupeInstruction(`目标正文：${body}`, `目标正文：${body}`)).toBe('')
    assertNoDuplicateBlocks(text)
  })

  it('removes the goal text when the instruction embeds it and keeps the rest', () => {
    const text = buildWorkerPrompt(facts({
      ticket: ticket({ goal: `目标正文：${body}` }),
      instruction: `目标正文：${body}\n补充：先查重再落盘。`,
    }))
    expect(text.split(body.trim()).length - 1).toBe(1)
    expect(text).toContain('补充：先查重再落盘。')
    assertNoDuplicateBlocks(text)
  })

  it('keeps the layout of a multi-line instruction after removing the goal body', () => {
    const lines = body.split('。').filter(Boolean).map(item => `${item}。`)
    const goal = lines.join('\n')
    const rest = dedupeInstruction(goal, `${lines.join(' ')}\n第一步：查重\n第二步：落盘\n第三步：跑机检`)
    expect(rest).toBe('第一步：查重\n第二步：落盘\n第三步：跑机检')

    const wrapped = dedupeInstruction(goal, `前置：先读台账。\n${lines.join('\n')}\n后置：写完跑机检。`)
    expect(wrapped).toContain('前置：先读台账。')
    expect(wrapped).toContain('后置：写完跑机检。')
    expect(wrapped).not.toContain('八段正文要点')
    expect(wrapped).not.toMatch(/\n{3,}/)

    const text = buildWorkerPrompt(facts({
      ticket: ticket({ goal }),
      instruction: `前置：先读台账。\n${lines.join('\n')}\n后置：写完跑机检。`,
    }))
    expect(text).toContain('前置：先读台账。')
    expect(text).toContain('后置：写完跑机检。')
    assertNoDuplicateBlocks(text)
  })

  it('rejects a prompt that repeats a block of 200 characters or more', () => {
    const repeated = `甲段：${body}\n乙段：${body}`
    expect(() => assertNoDuplicateBlocks(repeated)).toThrow(/重复段落/)
    expect(() => assertNoDuplicateBlocks('短句重复\n短句重复')).not.toThrow()
  })

  it('keeps dynamic segments to a summary and strips the goal body out of them', () => {
    const text = buildWorkerPrompt(facts({
      ticket: ticket({ goal: body }),
      origin: `来源：text m01137｜${body}`,
      imported: `已导入分析上下文：${body}`,
    }))
    expect(text.split(body).length - 1).toBe(1)
    assertNoDuplicateBlocks(text)
    const clipped = summarizeDynamic('历'.repeat(800), '别的目标')
    expect(clipped.length).toBe(DYNAMIC_SUMMARY_LIMIT)
    expect(clipped.endsWith('prompt.md）')).toBe(true)
    expect(summarizeDynamic('短摘要', '目标')).toBe('短摘要')
    const blocks = text.split('\n').filter(line => line.startsWith('来源：') || line.startsWith('已导入分析上下文'))
    for (const block of blocks) expect(block.length).toBeLessThanOrEqual(DYNAMIC_SUMMARY_LIMIT + 20)
  })

  it('drops the imported header when nothing is left to show', () => {
    const empty = buildWorkerPrompt(facts({ imported: '' }))
    expect(empty).not.toContain('已导入的历史上下文')
    const strippedAway = buildWorkerPrompt(facts({ ticket: ticket({ goal: body }), imported: body }))
    expect(strippedAway).not.toContain('已导入的历史上下文')
    const kept = buildWorkerPrompt(facts({ imported: '已导入分析上下文：观察一条' }))
    expect(kept).toContain('已导入的历史上下文：\n已导入分析上下文：观察一条')
  })

  it('keeps the layout of a multi-line imported segment', () => {
    const lines = body.split('。').filter(Boolean).map(item => `${item}。`)
    const goal = lines.join('\n')
    const imported = `已导入分析上下文：\n观察：目标里没有实现约束。\n${lines.join('\n')}`
    const summary = summarizeDynamic(imported, goal)
    expect(summary).toContain('已导入分析上下文：\n观察：目标里没有实现约束。')
    expect(summary.split('\n').length).toBe(2)
    expect(summary).not.toContain('八段正文要点')
  })
})

describe('titled blocks never keep an empty title', () => {
  it('omits a title when its body is empty', () => {
    const text = buildWorkerPrompt(facts({
      ticket: ticket({ goal: '', stages: [] }),
      instruction: '',
      stagePlan: '',
      origin: '',
      imported: '',
      prior: '',
      permission: '',
    }))
    const lines = text.split('\n')
    for (const title of ['本阶段计划', '最近汇报', '已导入的历史上下文']) {
      expect(text).not.toContain(title)
      expect(lines).not.toContain(`${title}：`)
    }
    expect(text).toContain('目标：未填写')
    expect(text).toContain('宿主授予的权限预设：未指定。')
    expect(text).toContain('流程：未排期')
    assertNoDuplicateBlocks(text)
  })

  it('keeps the title when the body has content', () => {
    const text = buildWorkerPrompt(facts({
      stagePlan: '- [PENDING] 需求执行（execute，agent-product）',
      prior: '- 2026-11-09T00:00:00.000Z ready：上一轮汇报',
      imported: '- 分析：text m01137',
    }))
    for (const title of ['本阶段计划', '最近汇报', '已导入的历史上下文', '验收标准']) expect(text).toContain(`${title}：`)
  })
})

describe('static layers stay static', () => {
  it('keeps ticket facts out of the role and orchestrator text', () => {
    for (const text of [rolePrompt(), ORCHESTRATOR_PROMPT]) {
      expect(text).not.toContain('SA-1')
      expect(text).not.toContain('当前阶段')
      expect(text).not.toContain('workspace-write')
      expect(text).not.toContain('权限预设')
      expect(text).not.toMatch(/AC-\d/)
      expect(text).not.toContain('目标：')
    }
  })
})
