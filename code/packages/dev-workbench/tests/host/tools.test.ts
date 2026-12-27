import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { registerTools, renderToolResult, toolDescriptor, workbenchEndpointKeys, workbenchMethods } from '../../src/host/tools.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')
// 端点清单以 Host 服务上的 @Remote 装饰器为准：漏一个描述符会让 registerTools 整体失败，Agent 一个 dsh_dev_* 都拿不到。
const source = readFileSync(new URL('../../src/host/index.ts', import.meta.url), 'utf8')
const endpoints = [...source.matchAll(/@Remote\('([A-Za-z0-9_]+)'\)/g)].map(match => match[1]!)
describe('agent tool mapping', () => {
  it('covers every remote endpoint with a descriptor or an explicit exclusion', () => {
    expect(endpoints.length).toBeGreaterThan(50)
    const missing = endpoints.filter(key => {
      try { toolDescriptor(key); return false } catch (error) { return !/not exposed as an Agent Tool/.test((error as Error).message) }
    })
    expect(missing).toEqual([])
  })
  it('keeps product document confirmation out of agent tools', () => {
    for (const key of ['reviewSnapshot', 'reviewStatus', 'confirmProductDocument', 'createWork', 'getWork', 'listWorks', 'updateWork', 'transitionWork', 'archiveWork', 'restoreWork', 'deleteWork', 'linkWorkProject', 'unlinkWorkProject', 'listProjectWorks', 'projectContext', 'confirmWorkRunContext', 'listWorkArtifacts', 'getWorkArtifact', 'createWorkArtifact', 'appendWorkArtifactVersion', 'submitWorkArtifact', 'startWorkArtifactReview', 'decideWorkArtifact', 'promoteWorkArtifact']) {
      expect(() => toolDescriptor(key)).toThrow('not exposed as an Agent Tool')
    }
  })
  it('exposes the project init tools the preset instructs the agent to call', () => {
    expect(toolDescriptor('inspectProjectInit').name).toBe('dsh_dev_inspect_project_init')
    expect(toolDescriptor('prepareProjectInit').name).toBe('dsh_dev_prepare_project_init')
  })
  it('ignores other Remote namespaces instead of failing tool mapping at startup', () => {
    const methods = workbenchMethods([
      ['testWorkbench/files', { marker: 'workbench' }],
      ['superagent/agents', { marker: 'superagent' }],
      ['superagent/board', { marker: 'superagent' }],
    ] as const)
    expect(methods.map(([endpoint]) => endpoint)).toEqual(['testWorkbench/files'])
    expect(workbenchEndpointKeys(['testWorkbench/files', 'superagent/agents'])).toEqual(['testWorkbench/files'])
  })
  it('renders the draft versionId alias so agents need no state-file read', () => {
    const text = renderToolResult('requirementVersionCreateDraft', { ok: true, versionId: 'RV-DEMO-REQ-001-0001', revision: 1 })
    expect(text).toContain('RV-DEMO-REQ-001-0001')
  })
  it('checks and projects the actual registered Workbench tools before returning scoped project data', async () => {
    const registered = new Map<string, { execute(args: unknown, context: unknown): Promise<unknown> }>()
    const ctx = { tools: { register: (tool: { name: string; execute(args: unknown, context: unknown): Promise<unknown> }) => { registered.set(tool.name, tool); return () => {} } } }
    let root = 'C:/synthetic-workspace'
    const projects = ['P','Q','X'].map(id => ({ id, name:id, path:root+'/'+id, projectRoot:root+'/'+id }))
    const scope = { workspaceRoot: root, projects: projects.slice(0,2).map(row=>({id:row.id,projectRoot:row.projectRoot,projectPath:row.path})) }
    const tasks = [
      {taskId:'p',projectId:'P',workspaceRoot:root}, {taskId:'q',projectId:'Q',workspaceRoot:root},
      {taskId:'x',projectId:'X',workspaceRoot:root}, {taskId:'old',projectId:'P',workspaceRoot:'C:/other-workspace'},
    ]
    const reads: string[] = []
    const fake = {
      toolWorkspaceRoot: () => root,
      workspace: async () => ({configured:true,workspaceRoot:root,pythonExecutable:'python',runtimeRoot:'runtime',projects,defaultProjectId:'X',warnings:['X'],message:'all project data'}),
      listFeedback: async (projectId:string) => { reads.push('feedback:'+projectId); return {feedback:[]} },
      overview: async (request:{projectIds:string[]}) => { reads.push('overview:'+request.projectIds.join(',')); return {} },
      cockpit: async () => { reads.push('cockpit'); return {} },
      getFeedbackWorkflow: async () => ({ projectId: 'X' }),
      tasks: async () => tasks,
      task: async (taskId:string) => tasks.find(task=>task.taskId===taskId),
      toolTaskProjectIdentity: (taskId:string) => {const row=tasks.find(task=>task.taskId===taskId);return row&&{projectRoot:scope.workspaceRoot+'/'+row.projectId,projectPath:scope.workspaceRoot+'/'+row.projectId}},
      logs: async (taskId:string) => { reads.push('logs:'+taskId); return {text:'synthetic',nextCursor:0,done:true} },
    }
    const service = new Proxy(fake, { get: (target, key) => (target as Record<PropertyKey,unknown>)[key] ?? (async()=>({})) })
    const rebound={workspaceRoot:scope.workspaceRoot,projects:[{id:'P',projectRoot:scope.workspaceRoot+'/P',projectPath:scope.workspaceRoot+'/alternate-assets'}]}
    const dispose = await registerTools(ctx as never, service as never, packageRoot, ()=>'', async id=>id==='sa-scope'?scope:id==='sa-rebound'?rebound:id==='sa-empty'?{workspaceRoot:scope.workspaceRoot,projects:[]}:undefined)
    const call=(name:string,args:unknown,session='sa-scope')=>registered.get(name)!.execute(args,{agent:{id:session},signal:new AbortController().signal})
    try {
      await expect(call('dsh_dev_get_feedback',{projectId:'X'})).rejects.toThrow()
      expect(reads).toEqual([])
      await expect(call('dsh_dev_get_feedback',{projectId:'P'})).resolves.toEqual({feedback:[]})
      await expect(call('dsh_dev_get_overview',{request:{projectIds:['P','Q']}})).resolves.toEqual({})
      await expect(call('dsh_dev_get_overview',{request:{projectIds:[]}})).rejects.toThrow()
      await expect(call('dsh_dev_get_cockpit',{})).rejects.toThrow()
      await expect(call('dsh_dev_get_feedback_workflow',{request:{workspaceRoot:root}})).rejects.toThrow()
      await expect(call('dsh_dev_get_feedback_workflow',{request:{workspaceRoot:root,sessionId:'sa-scope'}})).rejects.toThrow()
      const workspace=await call('dsh_dev_get_workspace',{}) as {projects:unknown[];warnings?:unknown;defaultProjectId?:string}
      expect(workspace.projects).toEqual(projects.slice(0,2));expect(workspace.warnings).toBeUndefined();expect(workspace.defaultProjectId).toBeUndefined()
      await expect(call('dsh_dev_list_tasks',{})).resolves.toEqual(tasks.slice(0,2))
      await expect(call('dsh_dev_get_task',{taskId:'p'})).resolves.toEqual(tasks[0])
      for(const id of ['x','old']) { await expect(call('dsh_dev_get_task',{taskId:id})).rejects.toThrow();await expect(call('dsh_dev_get_logs',{taskId:id,cursor:0})).rejects.toThrow() }
      await expect(call('dsh_dev_get_logs',{taskId:'q',cursor:0})).resolves.toMatchObject({text:'synthetic'})
      await expect(call('dsh_dev_get_workspace',{},'sa-empty')).rejects.toThrow()
      await expect(call('dsh_dev_get_feedback',{projectId:'P'},'sa-unregistered')).rejects.toThrow()
      await expect(call('dsh_dev_get_workspace',{},'professional')).resolves.toMatchObject({projects})
      expect(reads).toEqual(['feedback:P','overview:P,Q','logs:q'])
      // The original session remains live while the Host switches workspace to a
      // different project with the same stable ID, or re-registers P at a different root.
      root = 'C:/other-workspace'
      projects[0]!.projectRoot = root + '/P'
      projects[1]!.projectRoot = root + '/Q'
      await expect(call('dsh_dev_get_workspace',{})).rejects.toThrow()
      await expect(call('dsh_dev_get_feedback',{projectId:'P'})).rejects.toThrow()
      await expect(call('dsh_dev_list_tasks',{})).rejects.toThrow()
      await expect(call('dsh_dev_get_logs',{taskId:'old',cursor:0})).rejects.toThrow()
      root = 'C:/synthetic-workspace'
      projects[0]!.projectRoot = root + '/replacement-P'
      projects[1]!.projectRoot = root + '/Q'
      await expect(call('dsh_dev_get_feedback',{projectId:'P'})).rejects.toThrow()
      await expect(call('dsh_dev_get_task',{taskId:'p'})).rejects.toThrow()
      const narrowed=await call('dsh_dev_get_workspace',{}) as {projects:unknown[]}
      expect(narrowed.projects).toEqual([projects[1]])
      projects[0]!.projectRoot = root + '/P'
      projects[0]!.path = root + '/alternate-assets'
      await expect(call('dsh_dev_get_feedback',{projectId:'P'})).rejects.toThrow()
      await expect(call('dsh_dev_get_feedback',{projectId:'Q'})).resolves.toEqual({feedback:[]})
      // A freshly bound replacement project cannot read a prior Task's logs.
      await expect(call('dsh_dev_get_task',{taskId:'p'},'sa-rebound')).rejects.toThrow()
      await expect(call('dsh_dev_get_logs',{taskId:'p',cursor:0},'sa-rebound')).rejects.toThrow()
      await expect(call('dsh_dev_list_tasks',{},'sa-rebound')).resolves.toEqual([])
    } finally { dispose() }
  },60_000)
  it('registers the real generated artifact without choking on superagent endpoints', async () => {
    const registered: string[] = []
    const ctx = { tools: { register: (tool: { name: string }) => { registered.push(tool.name); return () => {} } } }
    const service = new Proxy({}, { get: () => async () => ({}) })
    const dispose = await registerTools(ctx as never, service as never, packageRoot)
    expect(registered.length).toBeGreaterThan(50)
    expect(registered).toContain('dsh_dev_inspect_project_init')
    dispose()
    expect(registered.length).toBeGreaterThan(0)
    // 这里要读真实的生成物并逐个建描述符，本身就要数秒；默认 5s 在整包并发跑时会偶发超时。
  }, 60_000)
})
