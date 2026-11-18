import type {
  AssetView,
  DocumentContent,
  DocumentList,
  ProjectContextProject,
  ProjectContextRequest,
  ProjectContextView,
  ProjectView,
  WorkspaceView,
} from '../shared/api.js'

export interface ProjectContextReader {
  workspace(signal: AbortSignal): Promise<WorkspaceView>
  project(projectId: string, signal: AbortSignal): Promise<ProjectView>
  assets(projectId: string, signal: AbortSignal): Promise<AssetView>
  documents(projectId: string, signal: AbortSignal): Promise<DocumentList>
  document(projectId: string, path: string, signal: AbortSignal): Promise<DocumentContent>
  /** Throws when the configured workspace changes while the read is in flight. */
  assertCurrent?(): void
  /** Re-checks that this project is still registered and accessible before/after each source read. */
  assertAccess?(projectId: string, signal: AbortSignal): Promise<void>
}

const MAX_DOCUMENTS_PER_REQUEST = 20

function validateRequest(request: ProjectContextRequest): { projectId: string; documentPaths: string[] } {
  const projectId = request.projectId?.trim()
  if (!projectId) throw new Error('Project Context 缺少 projectId。')
  const documentPaths = request.documentPaths ?? []
  if (!Array.isArray(documentPaths) || documentPaths.length > MAX_DOCUMENTS_PER_REQUEST) {
    throw new Error(`单次 Project Context 最多读取 ${MAX_DOCUMENTS_PER_REQUEST} 份项目文档。`)
  }
  const normalized = documentPaths.map(path => {
    if (typeof path !== 'string' || !path.trim()) throw new Error('文档路径不能为空。')
    const value = path.trim()
    if (value.startsWith('/') || value.startsWith('\\') || /^[a-z]:/i.test(value) || value.split(/[\\/]/).includes('..')) {
      throw new Error('不允许读取项目目录之外的文档：' + value)
    }
    return value
  })
  if (new Set(normalized).size !== normalized.length) throw new Error('documentPaths 不允许重复。')
  return { projectId, documentPaths: normalized }
}

/**
 * Read-only project context facade. Project membership is derived from the active
 * workspace registry; document bodies can only be read from its document catalog.
 */
export class ProjectContextService {
  constructor(private readonly reader: ProjectContextReader) {}

  async read(request: ProjectContextRequest, signal: AbortSignal): Promise<ProjectContextView> {
    const { projectId, documentPaths } = validateRequest(request)
    signal.throwIfAborted()
    this.reader.assertCurrent?.()
    const workspace = await this.reader.workspace(signal)
    signal.throwIfAborted()
    this.reader.assertCurrent?.()
    if (!workspace.configured) throw new Error(workspace.message || '项目工作区尚未配置。')
    if (!workspace.projects.some(project => project.id === projectId)) {
      throw new Error(`项目未登记或当前工作区无权访问（not registered）：${projectId}`)
    }

    const projectView = request.includeProject === false ? undefined : await this.reader.project(projectId, signal)
    signal.throwIfAborted()
    this.reader.assertCurrent?.()
    if (request.includeProject !== false) await this.reader.assertAccess?.(projectId, signal)
    if (projectView && projectView.project.id !== projectId) throw new Error('项目概况返回了不匹配的 projectId。')
    const project: ProjectContextProject | undefined = projectView ? {
      project: projectView.project,
      cases: projectView.cases,
      ...(projectView.development ? { development: projectView.development } : {}),
      ...(projectView.revision ? { revision: projectView.revision } : {}),
      ...(projectView.conventions ? { conventions: projectView.conventions } : {}),
    } : undefined

    const assets = request.includeAssets === false ? undefined : await this.reader.assets(projectId, signal)
    signal.throwIfAborted()
    this.reader.assertCurrent?.()
    if (request.includeAssets !== false) {
      await this.reader.assertAccess?.(projectId, signal)
      if (assets && assets.projectId !== projectId) throw new Error('项目资产返回了不匹配的 projectId。')
    }

    const documentIndex = await this.reader.documents(projectId, signal)
    signal.throwIfAborted()
    this.reader.assertCurrent?.()
    await this.reader.assertAccess?.(projectId, signal)
    if (documentIndex.projectId !== projectId) throw new Error('项目文档索引返回了不匹配的 projectId。')

    const availablePaths = new Set(documentIndex.documents.map(item => item.path))
    const missing = documentPaths.filter(path => !availablePaths.has(path))
    if (missing.length) throw new Error(`请求的文档不在当前项目文档目录中：${missing.join('、')}`)

    const documents: DocumentContent[] = []
    for (const path of documentPaths) {
      signal.throwIfAborted()
      this.reader.assertCurrent?.()
      await this.reader.assertAccess?.(projectId, signal)
      const document = await this.reader.document(projectId, path, signal)
      signal.throwIfAborted()
      this.reader.assertCurrent?.()
      await this.reader.assertAccess?.(projectId, signal)
      if (document.path !== path) throw new Error(`文档读取结果路径不匹配：${path}`)
      documents.push(document)
    }

    return {
      projectId,
      access: { decision: 'allowed', scope: 'workspace_registered_project' },
      assembledAt: new Date().toISOString(),
      ...(project ? { project } : {}),
      ...(assets ? { assets } : {}),
      documentIndex,
      documents,
    }
  }
}
