import type { CreateTicketInput } from '../shared/api.ts'

/** The one tool that proposes a Ticket; creating stays a separate user action. */
export const DRAFT_TOOL = 'dsh_superagent_draft'

export interface DraftEntry {
  callId: string
  phase: 'preparing' | 'result'
  /** Parsed `{draft:true,...}` payload from the tool result. */
  draft?: Record<string, unknown>
  /** Human-readable failure when the call produced no draft. */
  error?: string
  time: number
  running: boolean
  /** Equal drafts emitted in the same model turn; the first one is shown. */
  duplicates: number
  signature?: string
}

type ToolNode = {
  kind?: string
  callId?: string
  name?: string
  time?: number
  args?: unknown
  content?: readonly { type?: string; text?: string }[]
  isError?: boolean
}

type RunningCall = { callId?: string; name?: string; time?: number; args?: unknown }

/** Read a structured tool argument without assuming a plain object. */
export function toolArg<T>(args: unknown, key: string): T | undefined {
  const bag = args as { value?: (name: string) => unknown; [name: string]: unknown } | undefined
  if (!bag) return undefined
  if (typeof bag.value === 'function') {
    try {
      const value = bag.value(key)
      if (value !== undefined) return value as T
    } catch { /* argument not complete yet */ }
  }
  return bag[key] as T | undefined
}

/** The result block carries the complete draft; call args can be partial while streaming. */
export function resultDraft(block: unknown): Record<string, unknown> | undefined {
  if (!block || typeof block !== 'object') return undefined
  const content = (block as { content?: readonly { type?: string; text?: string }[] }).content
  for (const item of content ?? []) {
    if (item?.type !== 'text' || !item.text) continue
    try {
      const parsed: unknown = JSON.parse(item.text)
      if (parsed && typeof parsed === 'object' && (parsed as { draft?: unknown }).draft === true) {
        return parsed as Record<string, unknown>
      }
    } catch { /* not a draft payload */ }
  }
  return undefined
}

function resultText(block: ToolNode): string {
  return (block.content ?? [])
    .filter(item => item?.type === 'text' && item.text)
    .map(item => item.text ?? '')
    .join('\n')
    .trim()
}

function timeOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Normalises the fields that make two drafts the same request. */
export function draftSignature(draft: Record<string, unknown>): string {
  const origin = draft.origin as { kind?: unknown; id?: unknown } | undefined
  return [
    String(draft.projectId ?? ''),
    String(draft.title ?? '').trim(),
    String(draft.goal ?? '').trim(),
    String(draft.kind ?? ''),
    String(draft.workflowRisk ?? ''),
    origin?.kind ? `${String(origin.kind)}:${String(origin.id ?? '')}` : '',
  ].join('\u0001')
}

export function draftRequestId(callId: string): string {
  return `draft:${callId}`
}

function isDraftEntry(value: DraftEntry | undefined): value is DraftEntry {
  return Boolean(value)
}

/**
 * Collects the visible draft cards from a Chat snapshot. A draft is a UI
 * projection of the tool result, never a second ledger: the Ticket is only
 * created when the user presses the card's primary action.
 */
export function collectDrafts(nodes: readonly unknown[], runningCalls: readonly unknown[]): DraftEntry[] {
  const entries = new Map<string, DraftEntry>()
  for (const raw of nodes) {
    const node = raw as ToolNode
    if (node?.kind !== 'tool-result' || node.name !== DRAFT_TOOL || !node.callId) continue
    const draft = resultDraft(node)
    const text = resultText(node)
    entries.set(node.callId, {
      callId: node.callId,
      phase: 'result',
      draft,
      error: draft ? undefined : text && /^(Error|错误)[:：]/i.test(text) ? text : '主控没有返回任务草稿。',
      time: timeOf(node.time),
      running: false,
      duplicates: 0,
      signature: draft ? draftSignature(draft) : undefined,
    })
  }
  for (const raw of runningCalls) {
    const call = raw as RunningCall
    if (call?.name !== DRAFT_TOOL || !call.callId || entries.has(call.callId)) continue
    entries.set(call.callId, {
      callId: call.callId,
      phase: 'preparing',
      time: timeOf(call.time),
      running: true,
      duplicates: 0,
    })
  }

  const sorted = [...entries.values()].sort((left, right) => right.time - left.time)
  const kept: DraftEntry[] = []
  for (const entry of sorted) {
    // The model occasionally calls the tool twice in one turn. Same content
    // within ten minutes is one card; the first (newest) one stays executable.
    const previous = entry.signature
      ? kept.find(item => item.signature === entry.signature && Math.abs(item.time - entry.time) <= 10 * 60 * 1000)
      : undefined
    if (previous && isDraftEntry(previous)) {
      previous.duplicates += 1
      continue
    }
    kept.push(entry)
  }
  return kept
}

/** Message used by page handoffs: the main Agent decides, the card only proposes. */
export function taskHandoffMessage(input: {
  title: string
  projectId: string
  body: string
  origin?: { kind: string; id: string; title: string }
  moduleId?: string
  acceptance?: string
  stages?: string[]
  kind?: string
}): string {
  return [
    '【任务交接 · 来自开发工作台】',
    input.origin ? `来源：${input.origin.title}（${input.origin.kind} ${input.origin.id}）` : '来源：开发工作台页面操作',
    `项目：${input.projectId}`,
    `标题：${input.title}`,
    input.moduleId ? `目标模块：${input.moduleId}` : '',
    input.kind ? `建议任务类型：${input.kind}` : '',
    input.stages?.length ? `建议阶段：${input.stages.join(' → ')}` : '',
    '',
    '原始说明：',
    input.body.trim(),
    '',
    input.acceptance?.trim() ? `验收要求：\n${input.acceptance.trim()}` : '',
    '请主控 Agent：先读取现有需求、模块和同类资产并查重，然后一次只问 1 个问题（给 2–4 个可点选项，推荐项排第一），不要提需要打字作答的开放问题，逐题把范围、验收口径和边界问清楚；答完把需求草稿全文写在对话正文里，并在末尾写明「落库方式」（主控会话只读，不能调用 dsh_dev_* 写工具；可选：输出四份文件全文由用户落盘，或建议创建任务单交执行 Agent 写）。',
    '不要在对话里生成任务卡，不要直接调用 dsh_superagent_submit，不要修改已 active 的需求正文。',
  ].filter(Boolean).join('\n')
}

/** Convenience for a handoff input being turned into a CreateTicketInput shape. */
export type DraftTicketInput = Pick<CreateTicketInput, 'projectId' | 'title' | 'goal'>
