import type { AgentPreset } from '../shared/agent-preset.js'

/**
 * 工作入口卡片：只描述「这次要完成什么工作」，不是固定工作流，也不绑定角色。
 * 入口只负责把一句工作目标变成一次带上下文的 Agent 任务；具体路径由主控在计划里决定。
 */
export interface EntryCard {
  id: string
  title: string
  description: string
  preset: AgentPreset
  /** 任务类型：只声明这类工作是什么，具体路径仍由主控在计划里决定。 */
  kind: string
  /** 这类工作通常经过的阶段范围；主控可以增删，但入口的语义要传下去。 */
  stages: readonly string[]
  /** 该入口的工作需要测试环境；选中环境后才允许交接。 */
  needsEnv?: boolean
  /** 交给主控时写入任务交接载荷的期望产物。 */
  expected: readonly string[]
  /** 任务目标模板，`{project}` 会被替换成当前项目名。 */
  objective: string
}

export interface ScenarioTaskEntry {
  readonly order: number
  readonly card: EntryCard
}

/** Cross-scenario work is intentionally not owned by a single scenario. */
export const sharedTaskEntries: readonly ScenarioTaskEntry[] = [
    { order: 60, card: {
        id: 'full-feature',
        title: '完整功能研发',
        description: '从需求、方案、代码到验证走完一个功能，产出可评审的改动与证据。',
        preset: 'dev-workbench',
        kind: 'feature',
        stages: ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'],
        expected: ['方案与任务拆解', '代码改动与自测说明', '验证证据与交付说明'],
        objective: '完成「{project}」的一个完整功能研发',
    } },
]
