import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AgentView, BoardView, CapabilityView, ProjectOption, ProjectPolicy, PromptStateView, SavePromptsInput,
  TaskWorkflow, WorkspaceCapabilities,
} from '../shared/api.ts'
import type { SuperagentApi, SuperagentStore } from './store.ts'

/**
 * Agent 中心（工作台侧）读取与写入 SuperAgent 运行配置的唯一门面。
 *
 * 工作台只看到这个可选服务：插件未安装时两页降级为说明；服务存在时，能力目录、团队与规则、
 * 全局看板都通过这里拿数据，写操作（项目策略、团队提示词）也只走这一条路径——Host 对每个
 * Remote 做 `assertHumanRemote` 与 `expectedRevision`/`baseRevision` 校验，页面不复制 CAS 逻辑。
 */

export interface AgentCenterTeam {
  agents: AgentView[]
  capabilities: WorkspaceCapabilities
  maxConcurrentWorkers: number
}

/** 单个项目的看板投影；读取失败时只带原因，调用方显示「暂不可用」而不是 0。 */
export interface AgentCenterBoard {
  project: ProjectOption
  board?: BoardView
  tasks?: TaskWorkflow[]
  error?: string
}

export interface AgentCenterService {
  /** 工作区级能力目录（Agent + 工作台工具 + Python 测试引擎）。 */
  catalog(): Promise<CapabilityView[]>
  /** 团队运行摘要所需的一次性快照：agents / capabilities / maxConcurrentWorkers。 */
  team(): Promise<AgentCenterTeam>
  /** 全局看板：逐个项目读取看板，单项目失败不影响其它项目。 */
  boards(): Promise<AgentCenterBoard[]>
  policy(projectId: string): Promise<ProjectPolicy>
  /** 保存后重读策略，返回 Host 递增后的 revision；看板 store 停在同项目时同步它的快照。 */
  savePolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision: number): Promise<ProjectPolicy>
  prompts(): Promise<PromptStateView>
  savePrompts(input: SavePromptsInput): Promise<PromptStateView>
}

const BOARD_TIMEOUT_MS = 10_000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function unwrap<T>(call: Promise<RemoteResult<T>>): Promise<T> {
  const result = await call
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

function withTimeout<T>(call: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`读取超时（${Math.round(ms / 1000)} 秒）`)), ms)
    call.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

export function createAgentCenterService(
  api: SuperagentApi,
  store: SuperagentStore,
): AgentCenterService {
  return {
    async catalog(): Promise<CapabilityView[]> {
      return unwrap(api.getCapabilityCatalog())
    },
    async team(): Promise<AgentCenterTeam> {
      const workspace = await unwrap(api.workspace())
      return {
        agents: workspace.agents,
        capabilities: workspace.capabilities,
        maxConcurrentWorkers: workspace.maxConcurrentWorkers,
      }
    },
    async boards(): Promise<AgentCenterBoard[]> {
      const workspace = await unwrap(api.workspace())
      // 逐个项目独立读取：单个项目目录丢失只让该区块「暂不可用」，整页其余照常。
      return Promise.all(workspace.projects.map(async project => {
        try {
          const board = await withTimeout(unwrap(api.board(project.id)), BOARD_TIMEOUT_MS)
          return { project, board, tasks: board.tasks ?? [] }
        } catch (error) {
          return { project, error: messageOf(error) }
        }
      }))
    },
    async policy(projectId: string): Promise<ProjectPolicy> {
      return unwrap(api.projectPolicy(projectId))
    },
    async savePolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision: number): Promise<ProjectPolicy> {
      // revision 只由 Host 递增，不能出现在保存载荷里。
      const { revision: _readOnly, ...editable } = patch
      if (Object.keys(editable).length === 0) throw new Error('没有需要保存的策略修改')
      await unwrap(api.setProjectPolicy(projectId, editable, expectedRevision))
      const policy = await unwrap(api.projectPolicy(projectId))
      // 看板可能开着同一项目：同步它的策略快照，避免快捷开关拿旧 revision 触发假冲突。
      if (store.snapshot().projectId === projectId) {
        await store.loadPolicy().catch(() => undefined)
      }
      return policy
    },
    async prompts(): Promise<PromptStateView> {
      return unwrap(api.promptVersions())
    },
    async savePrompts(input: SavePromptsInput): Promise<PromptStateView> {
      return unwrap(api.savePrompts(input))
    },
  }
}
