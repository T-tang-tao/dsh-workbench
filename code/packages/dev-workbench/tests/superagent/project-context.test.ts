import { expect, it, vi } from 'vitest'
import type { ProjectContextRequest, ProjectContextView } from '../../src/shared/api.ts'
import type { WorkbenchPort } from '../../src/shared/ports.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'

const contextView = (documents: ProjectContextView['documents'] = []): ProjectContextView => ({
  projectId: 'demo',
  access: { decision: 'allowed', scope: 'workspace_registered_project' },
  assembledAt: '2026-11-18T00:00:00.000Z',
  documentIndex: {
    projectId: 'demo', roots: ['docs'],
    documents: [{ path: 'docs/README.md', title: '项目说明', module: 'docs', bytes: 32, mtime: 1794960000 }],
    errors: [], warnings: [],
  },
  documents,
})

function service(workbench: WorkbenchPort): SuperagentService {
  return Object.assign(Object.create(SuperagentService.prototype), { deps: { workbench } }) as SuperagentService
}

it('adds project Markdown documents to the SuperAgent context picker', async () => {
  const context = contextView()
  const workbench = {
    available: () => true,
    project: vi.fn().mockResolvedValue({ id: 'demo', name: 'Demo', projectRoot: '/workspace/demo' }),
    assets: vi.fn().mockResolvedValue({
      requirements: [{ requirementId: 'REQ-1', title: '登录需求', description: '支持登录' }],
      proposals: [],
      runs: [],
    }),
    context: vi.fn().mockResolvedValue(context),
  } as unknown as WorkbenchPort
  const items = await service(workbench).workbenchContext('demo')
  expect(items).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'requirement', id: 'REQ-1', title: '登录需求' }),
    expect.objectContaining({ kind: 'document', id: 'docs/README.md', title: '项目说明', revision: '1794960000:32' }),
  ]))
  expect(workbench.context).toHaveBeenCalledWith({ projectId: 'demo', includeProject: false, includeAssets: false })
})

it('loads selected Markdown document content through the permission-checked Context Center port', async () => {
  const selected = { path: 'docs/README.md', title: '项目说明', content: '# Demo', truncated: false, bytes: 6, mtime: 1794960000 }
  const workbench = {
    available: () => true,
    project: vi.fn().mockResolvedValue({ id: 'demo', name: 'Demo', projectRoot: '/workspace/demo' }),
    assets: vi.fn(),
    context: vi.fn(async (request: ProjectContextRequest) => request.documentPaths?.length ? contextView([selected]) : contextView()),
  } as unknown as WorkbenchPort
  const detail = await service(workbench).assetDetail('demo', 'document', 'docs/README.md')
  expect(detail).toMatchObject({ kind: 'document', id: 'docs/README.md', title: '项目说明', body: '# Demo' })
  expect(workbench.context).toHaveBeenCalledWith({
    projectId: 'demo', includeProject: false, includeAssets: false, documentPaths: ['docs/README.md'],
  })
})
