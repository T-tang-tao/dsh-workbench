import { describe, expect, it, vi } from 'vitest'
import type { AssetView, DocumentContent, DocumentList, ProjectContextRequest, ProjectView, WorkspaceView } from '../../src/shared/api.js'
import { ProjectContextService, type ProjectContextReader } from '../../src/context/project-context-service.js'

const workspace = (projects: { id: string; name: string; path: string; projectRoot: string }[] = [{ id: 'alpha', name: 'Alpha', path: '/workspace/alpha', projectRoot: '/workspace/alpha' }]): WorkspaceView => ({
  configured: true,
  workspaceRoot: '/workspace',
  pythonExecutable: 'python',
  runtimeRoot: '/runtime',
  projects,
  message: '',
})
const project = { project: { id: 'alpha', name: 'Alpha', path: '/workspace/alpha', projectRoot: '/workspace/alpha' }, environments: [], cases: [], defaultEnv: '', defaultSuite: '', defaultLevel: '', defaultReport: '' } as ProjectView
const assets = { projectId: 'alpha', generatedAt: '2026-11-18T00:00:00.000Z', requirements: [], functionalCases: [], defects: [], feedback: [], proposals: [], modules: [], summary: {}, errors: [], warnings: [] } as unknown as AssetView
const index: DocumentList = { projectId: 'alpha', roots: ['docs'], documents: [{ path: 'docs/README.md', title: 'README', module: 'project', bytes: 12, mtime: 1 }], errors: [], warnings: [] }
const document: DocumentContent = { path: 'docs/README.md', title: 'README', content: '# Alpha', truncated: false, bytes: 7, mtime: 1 }

function reader(overrides: Partial<ProjectContextReader> = {}): ProjectContextReader {
  return {
    workspace: vi.fn().mockResolvedValue(workspace()),
    project: vi.fn().mockResolvedValue(project),
    assets: vi.fn().mockResolvedValue(assets),
    documents: vi.fn().mockResolvedValue(index),
    document: vi.fn().mockResolvedValue(document),
    assertCurrent: vi.fn(),
    assertAccess: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}
const signal = () => new AbortController().signal

describe('ProjectContextService', () => {
  it('reads only registered project data and explicitly selected document bodies', async () => {
    const source = reader()
    const result = await new ProjectContextService(source).read({ projectId: 'alpha', documentPaths: ['docs/README.md'] }, signal())
    expect(result.access).toEqual({ decision: 'allowed', scope: 'workspace_registered_project' })
    expect(result.project).toMatchObject({ project: project.project, cases: [] })
    expect(result.project).not.toHaveProperty('environments')
    expect(result.assets).toEqual(assets)
    expect(result.documentIndex).toEqual(index)
    expect(result.documents).toEqual([document])
    expect(source.document).toHaveBeenCalledWith('alpha', 'docs/README.md', expect.any(AbortSignal))
    expect(source.assertAccess).toHaveBeenCalledTimes(5)
  })

  it('rejects a project outside the active workspace before reading its assets', async () => {
    const source = reader({ workspace: vi.fn().mockResolvedValue(workspace([])) })
    await expect(new ProjectContextService(source).read({ projectId: 'secret-project' }, signal())).rejects.toThrow('not registered')
    expect(source.project).not.toHaveBeenCalled()
    expect(source.assets).not.toHaveBeenCalled()
    expect(source.documents).not.toHaveBeenCalled()
  })

  it('rechecks project registration after a source read and stops when access is revoked', async () => {
    const source = reader({ assertAccess: vi.fn().mockRejectedValue(new Error('project access revoked')) })
    await expect(new ProjectContextService(source).read({ projectId: 'alpha' }, signal())).rejects.toThrow('project access revoked')
    expect(source.project).toHaveBeenCalledOnce()
    expect(source.assets).not.toHaveBeenCalled()
    expect(source.documents).not.toHaveBeenCalled()
  })

  it('rejects source projections that belong to a different project', async () => {
    const wrongProject = { ...project, project: { ...project.project, id: 'beta' } } as ProjectView
    await expect(new ProjectContextService(reader({ project: vi.fn().mockResolvedValue(wrongProject) })).read({ projectId: 'alpha' }, signal())).rejects.toThrow('项目概况返回了不匹配')
    const wrongAssets = { ...assets, projectId: 'beta' } as AssetView
    await expect(new ProjectContextService(reader({ assets: vi.fn().mockResolvedValue(wrongAssets) })).read({ projectId: 'alpha' }, signal())).rejects.toThrow('项目资产返回了不匹配')
  })


  it('rejects source projections that belong to a different project', async () => {
    const wrongProject = { ...project, project: { ...project.project, id: 'beta' } } as ProjectView
    await expect(new ProjectContextService(reader({ project: vi.fn().mockResolvedValue(wrongProject) })).read({ projectId: 'alpha' }, signal())).rejects.toThrow('项目概况返回了不匹配')
    const wrongAssets = { ...assets, projectId: 'beta' } as AssetView
    await expect(new ProjectContextService(reader({ assets: vi.fn().mockResolvedValue(wrongAssets) })).read({ projectId: 'alpha' }, signal())).rejects.toThrow('项目资产返回了不匹配')
  })

  it('does not read arbitrary paths that are absent from the project document catalog', async () => {
    const source = reader()
    await expect(new ProjectContextService(source).read({ projectId: 'alpha', documentPaths: ['../../outside.txt'] }, signal())).rejects.toThrow('目录之外')
    await expect(new ProjectContextService(source).read({ projectId: 'alpha', documentPaths: ['docs/private.md'] }, signal())).rejects.toThrow('不在当前项目文档目录中')
    expect(source.document).not.toHaveBeenCalled()
  })

  it('supports metadata-only context reads without loading project assets or document bodies', async () => {
    const source = reader()
    const result = await new ProjectContextService(source).read({ projectId: 'alpha', includeProject: false, includeAssets: false }, signal())
    expect(result.project).toBeUndefined()
    expect(result.assets).toBeUndefined()
    expect(result.documentIndex).toEqual(index)
    expect(result.documents).toEqual([])
    expect(source.project).not.toHaveBeenCalled()
    expect(source.assets).not.toHaveBeenCalled()
    expect(source.document).not.toHaveBeenCalled()
  })

  it('rejects duplicate or excessive document selections', async () => {
    const source = reader()
    await expect(new ProjectContextService(source).read({ projectId: 'alpha', documentPaths: ['docs/README.md', 'docs/README.md'] }, signal())).rejects.toThrow('不允许重复')
    await expect(new ProjectContextService(source).read({ projectId: 'alpha', documentPaths: Array.from({ length: 21 }, (_, i) => `docs/${i}.md`) }, signal())).rejects.toThrow('最多读取 20')
    expect(source.workspace).not.toHaveBeenCalled()
  })

  it('aborts promptly and detects workspace changes during a context read', async () => {
    const controller = new AbortController()
    controller.abort()
    const source = reader()
    await expect(new ProjectContextService(source).read({ projectId: 'alpha' }, controller.signal)).rejects.toThrow()
    expect(source.workspace).not.toHaveBeenCalled()

    const changed = reader({ assertCurrent: vi.fn().mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw new Error('workspace changed') }) })
    await expect(new ProjectContextService(changed).read({ projectId: 'alpha' }, signal())).rejects.toThrow('workspace changed')
    expect(changed.project).not.toHaveBeenCalled()
  })
})
