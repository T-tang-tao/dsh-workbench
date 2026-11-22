import { expect, it, vi } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import type { AssetView, DocumentContent, DocumentList, ProjectView, WorkspaceView } from '../../src/shared/api.ts'

function fixture(registered = true) {
  const config = { workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'C:/runtime' }
  const project = { project: { id: 'demo', name: 'Demo', path: 'C:/workspace/demo', projectRoot: 'C:/workspace/demo' }, environments: [], cases: [], defaultEnv: '', defaultSuite: '', defaultLevel: '', defaultReport: '' } as ProjectView
  const assets = { projectId: 'demo', generatedAt: '2026-11-18T00:00:00.000Z', requirements: [], functionalCases: [], defects: [], feedback: [], proposals: [], modules: [], summary: {}, errors: [], warnings: [] } as unknown as AssetView
  const documents: DocumentList = { projectId: 'demo', roots: ['docs'], documents: [{ path: 'docs/README.md', title: 'README', module: 'project', bytes: 8, mtime: 1 }], errors: [], warnings: [] }
  const document: DocumentContent = { path: 'docs/README.md', title: 'README', content: '# Demo', truncated: false, bytes: 6, mtime: 1 }
  const workspace: WorkspaceView = { configured: true, workspaceRoot: config.workspaceRoot, pythonExecutable: 'python', runtimeRoot: 'C:/runtime', projects: registered ? [{ id: 'demo', name: 'Demo', path: 'C:/workspace/demo', projectRoot: 'C:/workspace/demo' }] : [], message: '' }
  const query = vi.fn(async (action: string) => {
    if (action === 'workspace') return workspace
    if (action === 'project') return project
    if (action === 'assets') return assets
    if (action === 'documents') return documents
    if (action === 'document') return document
    throw new Error(`Unexpected action: ${action}`)
  })
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    snapshot: () => ({ ...config }),
    closing: false,
    query,
    workspace: vi.fn(async () => workspace),
  }) as TestWorkbench
  return { target, query, workspace, config }
}

it('exposes Project Context through Host after checking the active workspace registry', async () => {
  const f = fixture()
  const result = await f.target.projectContext({ projectId: 'demo', documentPaths: ['docs/README.md'] }, new AbortController().signal)
  expect(result.access).toEqual({ decision: 'allowed', scope: 'workspace_registered_project' })
  expect(result.project?.project.name).toBe('Demo')
  expect(result.assets?.projectId).toBe('demo')
  expect(result.documents[0].content).toBe('# Demo')
  const actions = f.query.mock.calls.map(([action]) => action)
  expect(actions).toContain('project')
  expect(actions).toContain('assets')
  expect(actions).toContain('documents')
  expect(actions).toContain('document')
})

it('rejects an unregistered project before querying project assets', async () => {
  const f = fixture(false)
  await expect(f.target.projectContext({ projectId: 'demo' }, new AbortController().signal)).rejects.toThrow('not registered')
  expect(f.query).not.toHaveBeenCalled()
})

it('does not return document bodies unless paths are selected and catalogued', async () => {
  const f = fixture()
  const result = await f.target.projectContext({ projectId: 'demo', includeAssets: false, includeProject: false }, new AbortController().signal)
  expect(result.project).toBeUndefined()
  expect(result.assets).toBeUndefined()
  expect(result.documents).toEqual([])
  const actions = f.query.mock.calls.map(([action]) => action)
  expect(actions).toContain('documents')
  expect(actions).not.toContain('project')
  expect(actions).not.toContain('assets')
  expect(actions).not.toContain('document')
  await expect(f.target.projectContext({ projectId: 'demo', documentPaths: ['docs/unknown.md'] }, new AbortController().signal)).rejects.toThrow('不在当前项目文档目录中')
  expect(f.query.mock.calls.some(([action]) => action === 'document')).toBe(false)
})

it('revalidates project registration during the read and stops before loading assets when access is revoked', async () => {
  const f = fixture()
  f.target.workspace = vi.fn()
    .mockResolvedValueOnce(f.workspace)
    .mockResolvedValueOnce({ ...f.workspace, projects: [] })
  await expect(f.target.projectContext({ projectId: 'demo' }, new AbortController().signal)).rejects.toThrow('not registered')
  const actions = f.query.mock.calls.map(([action]) => action)
  expect(actions).toContain('project')
  expect(actions).not.toContain('assets')
  expect(actions).not.toContain('documents')
})
