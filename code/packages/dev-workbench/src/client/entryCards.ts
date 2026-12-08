import type { AgentContext } from './agent.js'
import { allEntryCards } from '../scenarios/builtins.js'
import type { EntryCard } from '../scenarios/entry-card.js'
export type { EntryCard } from '../scenarios/entry-card.js'

/** Compatibility export; definitions are owned by their scenario packages. */
export const ENTRY_CARDS: readonly EntryCard[] = allEntryCards

export function entryCard(id: string): EntryCard | undefined {
  return ENTRY_CARDS.find(card => card.id === id)
}

/**
 * 生成交接上下文：带入口、任务类型与阶段范围，不预置具体计划。
 * `extra` 用于补环境、模块等页面已知信息；`intent` 优先用用户在输入框里写的那句话。
 */
export function entryCardContext(
  card: EntryCard,
  projectName: string,
  extra: Partial<AgentContext> & { intent?: string } = {},
): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const { intent, ...rest } = extra
  const trimmed = (intent ?? '').trim()
  return {
    handoffMode: 'task',
    entryId: card.id,
    preset: card.preset,
    title: card.title,
    taskKind: card.kind,
    taskStages: [...card.stages],
    objective: card.objective.replace('{project}', projectName),
    expected: [...card.expected],
    // 用户原话只做补充，不改写；空字符串不写入，避免任务卡出现空的「补充：」。
    ...(trimmed ? { intent: trimmed } : {}),
    ...rest,
  }
}
