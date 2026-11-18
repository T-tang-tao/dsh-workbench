import { expect, it, vi } from 'vitest'
import type { ProjectContextRequest, ProjectContextView } from '../../src/shared/api.ts'
import type { ContextCenterPort, RawWorkbench } from '../../src/shared/ports.ts'
import { WorkbenchAdapter } from '../../src/superagent/host/workbench.ts'

const contextView = {
  projectId: 'demo',
  access: { decision: 'allowed', scope: 'workspace_registered_project' },
  assembledAt: '2026-11-18T00:00:00.000Z',
  documentIndex: { projectId: 'demo', roots: ['docs'], documents: [], errors: [], warnings: [] },
  documents: [],
} as ProjectContextView

it('delegates context requests to the Host Context Center port without rewriting selection', async () => {
  const request: ProjectContextRequest = { projectId: 'demo', includeProject: false, includeAssets: false, documentPaths: ['docs/README.md'] }
  const context: ContextCenterPort = { context: vi.fn().mockResolvedValue(contextView) }
  const adapter = new WorkbenchAdapter({} as RawWorkbench, context)
  await expect(adapter.context(request)).resolves.toEqual(contextView)
  expect(context.context).toHaveBeenCalledWith(request)
})

it('keeps context optional for isolated adapters without a Host Context Center port', async () => {
  const adapter = new WorkbenchAdapter({} as RawWorkbench)
  await expect(adapter.context({ projectId: 'demo' })).resolves.toBeUndefined()
})
