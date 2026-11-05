import type { ProjectOption } from '../shared/api.ts'

export interface WorkbenchProject {
  id: string
  name: string
  projectRoot: string
}

export interface WorkbenchRun {
  taskId: string
  archiveComplete: boolean
  effectivePass: boolean
}

export interface WorkbenchAsset {
  requirements?: {
    requirementId: string
    title: string
    moduleId?: string
    description?: string
    acceptanceCriteria?: { id: string; text: string }[]
    status?: string
    updatedAt?: string
  }[]
  proposals?: {
    proposalId: string
    title: string
    status?: string
    description?: string
    plan?: string
    impact?: string
    updatedAt?: string
    moduleId?: string
  }[]
  runs?: WorkbenchRun[]
}

/**
 * Narrow, optional port onto the workbench host service. The superagent plugin
 * never imports workbench code: if the workbench is not installed, this adapter
 * reports unavailable and the plugin degrades rather than reading YAML itself.
 */
export interface WorkbenchPort {
  available(): boolean
  projects(): Promise<ProjectOption[]>
  /** 工作区根与默认项目；面板据此跟随工作台当前项目，不再自带项目列表。 */
  state?(): Promise<{ workspaceRoot?: string; defaultProjectId?: string }>
  project(projectId: string): Promise<WorkbenchProject | undefined>
  assets(projectId: string): Promise<WorkbenchAsset | undefined>
  run(taskId: string): Promise<WorkbenchRun | undefined>
}

interface RawWorkbench {
  workspace(signal?: AbortSignal): Promise<{ workspaceRoot?: string; defaultProjectId?: string; projects?: { id?: string; name?: string; path?: string; projectRoot?: string }[] }>
  project(projectId: string, signal?: AbortSignal): Promise<{ project?: { id?: string; name?: string; projectRoot?: string; path?: string } } | undefined>
  assets(projectId: string, signal?: AbortSignal): Promise<{ requirements?: Record<string, unknown>[]; proposals?: Record<string, unknown>[]; runs?: Record<string, unknown>[] } | undefined>
  task?(taskId: string, signal?: AbortSignal): Promise<Record<string, unknown> | undefined>
  history?(projectId?: string, signal?: AbortSignal): Promise<Record<string, unknown>[] | undefined>
}

export class WorkbenchAdapter implements WorkbenchPort {
  private readonly reported = new Set<string>()

  constructor(private readonly service: RawWorkbench | undefined) {}

  available(): boolean { return Boolean(this.service) }

  private signal(): AbortSignal { return new AbortController().signal }

  private report(scope: string, error: unknown): void {
    if (this.reported.has(scope)) return
    this.reported.add(scope)
    console.warn(`[superagent] workbench ${scope} failed:`, error)
  }

  async state(): Promise<{ workspaceRoot?: string; defaultProjectId?: string }> {
    if (!this.service) return {}
    try {
      const view = await this.service.workspace(this.signal())
      return {
        ...(typeof view.workspaceRoot === 'string' && view.workspaceRoot ? { workspaceRoot: view.workspaceRoot } : {}),
        ...(typeof view.defaultProjectId === 'string' && view.defaultProjectId ? { defaultProjectId: view.defaultProjectId } : {}),
      }
    } catch (error) {
      this.report('state', error)
      return {}
    }
  }

  async projects(): Promise<ProjectOption[]> {
    if (!this.service) return []
    try {
      const view = await this.service.workspace(this.signal())
      return (view.projects ?? [])
        .filter((item): item is { id: string; name?: string; projectRoot?: string; path?: string } => typeof item.id === 'string')
        .map(item => ({
          id: item.id,
          name: item.name ?? item.id,
          projectRoot: item.projectRoot ?? item.path ?? '',
        }))
    } catch (error) {
      this.report('projects', error)
      return []
    }
  }

  async project(projectId: string): Promise<WorkbenchProject | undefined> {
    if (!this.service) return undefined
    try {
      const raw = await this.service.project(projectId, this.signal())
      const view = raw?.project
      if (!view || typeof view.id !== 'string') return undefined
      return { id: view.id, name: view.name ?? view.id, projectRoot: view.projectRoot ?? view.path ?? '' }
    } catch (error) {
      this.report('project', error)
      return undefined
    }
  }

  async assets(projectId: string): Promise<WorkbenchAsset | undefined> {
    if (!this.service) return undefined
    try {
      const view = await this.service.assets(projectId, this.signal())
      if (!view) return undefined
      return {
        requirements: arrayOf<Record<string, unknown>>(view.requirements).map(row => ({
          requirementId: String(row.id ?? row.requirementId ?? ''),
          title: String(row.title ?? ''),
          moduleId: typeof row.module === 'string' ? row.module : undefined,
          description: typeof row.description === 'string' ? row.description : undefined,
          acceptanceCriteria: arrayOf<Record<string, unknown>>(row.acceptanceCriteria).map(item => ({
            id: String(item.id ?? ''),
            text: String(item.text ?? ''),
          })),
          status: typeof row.status === 'string' ? row.status : undefined,
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
        })).filter(row => row.requirementId),
        proposals: arrayOf<Record<string, unknown>>(view.proposals).map(row => ({
          proposalId: String(row.id ?? row.proposalId ?? ''),
          title: String(row.title ?? ''),
          status: typeof row.status === 'string' ? row.status : undefined,
          description: typeof row.description === 'string' ? row.description : undefined,
          plan: typeof row.plan === 'string' ? row.plan : undefined,
          impact: typeof row.impact === 'string' ? row.impact : undefined,
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
          moduleId: typeof row.module === 'string' ? row.module : undefined,
        })).filter(row => row.proposalId),
        runs: arrayOf<Record<string, unknown>>(view.runs).map(run => ({
          taskId: String(run.taskId ?? run.id ?? ''),
          archiveComplete: Boolean(run.archiveComplete),
          effectivePass: Boolean(run.effectivePass),
        })).filter(run => run.taskId),
      }
    } catch (error) {
      this.report('assets', error)
      return undefined
    }
  }

  async run(taskId: string): Promise<WorkbenchRun | undefined> {
    if (!this.service?.task) return undefined
    try {
      const view = await this.service.task(taskId, this.signal())
      if (!view) return undefined
      return {
        taskId: String(view.taskId ?? taskId),
        archiveComplete: Boolean(view.archiveComplete),
        effectivePass: Boolean(view.effectivePass),
      }
    } catch (error) {
      this.report('run', error)
      return undefined
    }
  }
}

function arrayOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : []
}
