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


it('revalidates the exact formal archive rather than trusting the old task flag', async () => {
  const task = vi.fn().mockResolvedValue({
    taskId: 'task-1', runId: 'run-1', projectId: 'demo', env: 'test', suite: 'api', status: 'completed',
    environmentRevision: 'c'.repeat(64), archiveComplete: true, effectivePass: true,
    sourceRevision: { root: '/project', commit: 'b'.repeat(40) },
  })
  const original = { runId: 'run-1', projectId: 'demo', env: 'test', suite: 'api', envRevision: 'c'.repeat(64), archiveComplete: true, effectivePass: true }
  const runArchive = vi.fn().mockResolvedValue(original)
  const adapter = new WorkbenchAdapter({ task, runArchive } as unknown as RawWorkbench)
  await expect(adapter.run('task-1')).resolves.toMatchObject({ archiveComplete: true, effectivePass: true })
  expect(runArchive).toHaveBeenCalledWith('demo', 'run-1', expect.any(AbortSignal))
  runArchive.mockResolvedValueOnce({ ...original, archiveComplete: false, effectivePass: false })
  await expect(adapter.run('task-1')).resolves.toMatchObject({ archiveComplete: false, effectivePass: false })
  runArchive.mockResolvedValueOnce({ ...original, runId: 'different' })
  await expect(adapter.run('task-1')).resolves.toMatchObject({ archiveComplete: false, effectivePass: false })
  runArchive.mockRejectedValueOnce(new Error('archive missing'))
  await expect(adapter.run('task-1')).resolves.toMatchObject({ archiveComplete: false, effectivePass: false })
  await expect(new WorkbenchAdapter({ task } as unknown as RawWorkbench).run('task-1')).resolves.toMatchObject({ archiveComplete: false, effectivePass: false })
})

it('does not expose requirement run proof if the trusted task scope or exact archive is unverified',async()=>{
 const execution={ticketId:'T1',assignmentId:'A1',scope:{bindings:[{requirementId:'REQ',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC1']}],unboundRequirementIds:[]},verified:true}
 const view={taskId:'task-1',runId:'run-1',projectId:'demo',env:'test',suite:'api',status:'completed',sourceRevision:{root:'/repo',commit:'b'.repeat(40)},environmentRevision:'c'.repeat(64),archiveComplete:true,effectivePass:true,requirementExecution:execution}
 const archive={runId:'run-1',projectId:'demo',env:'test',suite:'api',envRevision:'c'.repeat(64),archiveComplete:true,effectivePass:true,passedCases:[{caseId:'C1',requirementIds:['REQ'],acceptanceCriteria:['AC1']}]}
 const task=vi.fn().mockResolvedValue(view),runArchive=vi.fn().mockResolvedValue(archive),adapter=new WorkbenchAdapter({task,runArchive} as unknown as RawWorkbench)
 expect((await adapter.run('task-1'))?.requirementExecution).toEqual(execution)
 task.mockResolvedValueOnce({...view,requirementExecution:{...execution,verified:false}});expect((await adapter.run('task-1'))?.requirementExecution).toBeUndefined()
 runArchive.mockResolvedValueOnce({...archive,envRevision:'d'.repeat(64)});expect((await adapter.run('task-1'))?.requirementExecution).toBeUndefined()
})
