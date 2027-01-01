import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore, collectionKey } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { AssetView, CollectionView, ProjectInitDraft, ProjectInitPlan, ProjectInitProgress, ProjectInitResult, ProjectInitSourceScan, ProjectView, TaskView, WorkspaceView, EnvironmentHealth } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const workspace: WorkspaceView = { configured: true, workspaceRoot: 'C:/测试 workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', revision: 'workspace-1', projects: [{ id: 'a', name: 'A', path: 'C:/a' }, { id: 'b', name: 'B', path: 'C:/b' }] }
const project = (id: string): ProjectView => ({ project: workspace.projects.find(p => p.id === id)!, environments: [{ id: 'test', address: 'http://localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' })
const assets = (id: string): AssetView => ({ projectId: id, generatedAt: '', requirements: [], functionalCases: [], defects: [], modules: [], summary: { requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 }, errors: [], warnings: [] })
const emptySummary = () => ({ requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 })
const automationView = (projectId: string) => ({ projectId, apis: [], apiCases: [], scenarios: [], revision: '', errors: [], warnings: [] })
const impactView = (projectId: string) => ({ projectId, source: { url: '', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' }, mappings: [], analyses: [], plans: [], cursor: '', lastAttemptAt: '', lastSuccessAt: '', lastError: '', revision: '', errors: [], warnings: [] })
const cockpitView = () => ({ generatedAt: '', projectIds: [], ignoredProjectIds: [], projects: [], todos: [], summary: { projects: 0, activeProjects: null, pending: 0, requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, pendingReviews: 0, apiDefinitions: 0, apiCases: 0, businessScenarios: 0, testPlans: 0, defects: 0, openDefects: 0, openFeedback: 0, openProposals: 0 }, errors: [], warnings: [] })
const overviewView = (projectIds: string[]) => ({ projectIds, ignoredProjectIds: [], projects: projectIds.flatMap(id => { const row = workspace.projects.find(project => project.id === id); return row ? [{ project: row, summary: emptySummary(), errors: [], warnings: [] }] : [] }), summary: emptySummary(), generatedAt: '', errors: [] })
const passingTask = (): TaskView => ({ taskId: 'task-complete', runId: 'run-complete', projectId: 'a', workspaceRoot: workspace.workspaceRoot, env: 'test', suite: 'all', status: 'completed', createdAt: '', finishedAt: '', outputDir: 'out', archiveComplete: true, effectivePass: true, message: '', exitCode: 0, command: { executable: 'python', argv: [], cwd: '', display: '' } })
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((r, j) => { resolve = r; reject = j }); return { promise, resolve, reject } }
function fixture(overrides: Partial<WorkbenchRemote> = {}) {
  const calls = { project: 0, assets: 0, collect: 0, history: 0, cockpit: 0 }
  const api = {
    workspace: () => ok(workspace),
    project: (id: string) => { calls.project++; return ok(project(id)) },
    assets: (id: string) => { calls.assets++; return ok(assets(id)) },
    automation: (id: string) => ok(automationView(id)),
    impact: (id: string) => ok(impactView(id)),
    releases: (id: string) => ok({ projectId: id, generatedAt: '', revision: 0, ledgerPath: 'docs/功能模块/releases.yaml', ledgerFound: false, git: { available: false, reason: '', lastFetchedAt: '', refsFetched: false, repos: [], errors: [] }, releases: [], summary: { releases: 0, requirements: 0, merged: 0, inBaseline: 0, unknown: 0, blockers: 0 }, errors: [], warnings: [] }),
    overview: ({ projectIds }: { projectIds: string[] }) => ok(overviewView(projectIds)),
    // 驾驶舱是工作区级汇总：refresh 无条件重读它，这里必须存在，否则刷新会以「不是函数」失败。
    cockpit: () => { calls.cockpit++; return ok(cockpitView()) },
    collect: () => { calls.collect++; return ok({ items: [], errors: [] }) },
    historyPage: ({ offset, limit }: { offset: number; limit: number }) => { calls.history++; return ok({ items: [], offset, limit, total: 0 }) },
    refresh: () => ok({ invalidated: true }),
    documents: (id: string) => ok({ projectId: id, roots: [], documents: [], errors: [], warnings: [] }),
    productDocsBaseline: (id: string) => ok({ projectId: id, generatedAt: '', available: true, baseline: 'master', baselineRef: 'master', modules: [], errors: [], warnings: [] }),
    tasks: () => ok([]),
    ...overrides,
  } as unknown as WorkbenchRemote
  return { store: new WorkbenchStore(api), calls }
}
const initGit = (overrides: Partial<ProjectInitSourceScan['git']> = {}) => ({ isRepository: false, dirty: null, branch: '', ...overrides })
const initDraft = (overrides: Partial<ProjectInitDraft> = {}): ProjectInitDraft => ({
  mode: 'unified',
  projectId: 'new-project',
  name: '新项目',
  projectRoot: 'C:/workspace/new-project',
  assetsDir: 'C:/workspace/new-project/workspace',
  projectRootRelative: 'new-project',
  assetsDirRelative: 'new-project/workspace',
  acquisition: 'empty',
  workspaceGit: 'init',
  projectGit: 'init',
  remoteUrl: '',
  branch: '',
  localCodePath: '',
  sourceRepo: 'code',
  requirementDraft: {
    title: '初始化订单服务',
    description: '建立可维护的订单服务项目骨架。',
    moduleId: 'order',
    acceptance: '项目可通过工作台打开，首条需求已生成。',
  },
  verification: [],
  existingManifest: false,
  manifestPath: '',
  sourcePath: '',
  publishStrategy: 'publish',
  expectedRevision: 'workspace-1',
  ...overrides,
})
const initPlan = (overrides: Partial<ProjectInitPlan> = {}): ProjectInitPlan => ({
  schemaVersion: 1,
  initId: 'init-1',
  expectedRevision: 'workspace-1',
  planDigest: 'digest-1',
  createdAt: '2026-10-30T10:00:00+08:00',
  draft: initDraft(),
  detected: {
    sourcePath: 'C:/workspace/new-project',
    sourceExists: false,
    sourceIsDirectory: false,
    manifestPath: '',
    existingProjectId: '',
    existingProjectRoot: '',
    existingAssetsDir: '',
    hasCode: false,
    hasWorkspace: false,
    projectGit: initGit(),
    assetsGit: initGit(),
    workspaceGit: initGit(),
  },
  actions: { create: [], clone: '', preserve: [], never: [] },
  warnings: [],
  blockingIssues: [],
  ...overrides,
})
const initScan = (overrides: Partial<ProjectInitSourceScan> = {}): ProjectInitSourceScan => ({
  path: 'C:/workspace/new-project',
  exists: true,
  isDirectory: true,
  manifestPath: '',
  projectId: '',
  projectRoot: '',
  assetsDir: '',
  codeDir: '',
  workspaceDir: '',
  hasCode: false,
  hasWorkspace: false,
  git: initGit(),
  ...overrides,
})
const initResult = (overrides: Partial<ProjectInitResult> = {}): ProjectInitResult => ({
  initId: 'init-1',
  state: 'completed',
  projectId: 'new-project',
  projectName: '新项目',
  projectRoot: 'C:/workspace/new-project',
  assetsDir: 'C:/workspace/new-project/workspace',
  createdFiles: [],
  sourceStatus: 'empty',
  gitStatus: { project: initGit(), assets: initGit() },
  requirementId: 'REQ-1',
  requirementPath: 'C:/workspace/new-project/workspace/requirements/REQ-1.yaml',
  validations: [],
  notExecuted: [],
  warnings: [],
  errors: [],
  registered: true,
  ...overrides,
})
const initStatus = (overrides: Partial<ProjectInitProgress> = {}): ProjectInitProgress => ({
  initId: 'init-1',
  state: 'prepared',
  stage: 'prepared',
  stages: ['校验计划', '获取代码', '登记项目'],
  plan: initPlan(),
  planDigest: 'digest-1',
  expectedRevision: 'workspace-1',
  updatedAt: '',
  error: '',
  cancelRequested: false,
  ...overrides,
})
function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key) },
    setItem: (key, value) => { values.set(key, String(value)) },
  }
}
afterEach(() => vi.unstubAllGlobals())

describe('shared workbench read model', () => {
  it('retains failed upload cleanup at its origin across project and workspace switches until retry succeeds', async () => {
    const cancelFileUpload=vi.fn().mockRejectedValueOnce(new Error('cleanup connection lost')).mockImplementation(()=>ok({projectId:'a',files:[],maxFileBytes:20*1024*1024,maxChunkBytes:256*1024}))
    let currentWorkspace=workspace
    const {store}=fixture({workspace:()=>ok(currentWorkspace),cancelFileUpload})
    await store.loadWorkspace()
    const request={workspaceRoot:workspace.workspaceRoot,projectId:'a',uploadId:'upload-one'}
    await expect(store.cancelFileUpload(request,'requirements.pdf')).rejects.toThrow('cleanup connection lost')
    expect(store.getSnapshot().pendingFileCleanups).toEqual([{...request,name:'requirements.pdf',error:'cleanup connection lost',cleaning:false}])
    await store.selectProject('b');currentWorkspace={...workspace,workspaceRoot:'D:/other'};await store.loadWorkspace(true)
    expect(store.getSnapshot().pendingFileCleanups).toHaveLength(1)
    await store.cancelFileUpload(request,'requirements.pdf')
    expect(cancelFileUpload).toHaveBeenLastCalledWith(request)
    expect(store.getSnapshot().pendingFileCleanups).toEqual([])
    expect(store.getSnapshot().files).toBeUndefined()
    expect(store.getSnapshot().notice).not.toContain('清理')
  })

  it('retries a busy write instead of surfacing the project busy error to the user', async () => {
    // FB-20261031-071/072：宿主 busy 表示写锁没拿到、操作没有执行，客户端必须等一会儿重试，
    // 而不是把「项目正忙」直接弹给用户让他手动重来（撤销入口会因此消失）。
    vi.useFakeTimers()
    try {
      const updateProposal = vi.fn()
        .mockResolvedValueOnce({ ok: false, error: { code: 'dev-workbench/busy', message: '项目 a 正忙（busy）：分析、保存、收集、探活或移除尚未完成，请稍后重试。' } })
        .mockImplementation(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'PROP-1', status: 'accepted' }) }))
      const { store } = fixture({ updateProposal } as Partial<WorkbenchRemote>)
      await store.loadWorkspace()
      await store.selectProject('a')
      const saving = store.updateProposalStatus('PROP-1', 'accepted')
      await vi.advanceTimersByTimeAsync(1500)
      await expect(saving).resolves.toBe(true)
      expect(updateProposal).toHaveBeenCalledTimes(2)
      expect(store.getSnapshot().error).toBe('')
    } finally { vi.useRealTimers() }
  })

  it('submits the selected feedback revision and preserves a conflict instead of overwriting', async () => {
    const updateFeedback = vi.fn().mockImplementation(() => ok({ ok: false, errorCode: 'CONFLICT', errorMessage: 'revision conflict' }))
    const { store } = fixture({ updateFeedback } as Partial<WorkbenchRemote>)
    await store.loadWorkspace()
    await store.selectProject('a')
    await expect(store.updateFeedbackStatus('FB-1', 'converted', 'REQ-1', 3)).resolves.toBe(false)
    expect(updateFeedback).toHaveBeenCalledExactlyOnceWith({ projectId: 'a', feedbackId: 'FB-1', status: 'converted', linkedRequirementId: 'REQ-1', expectedRevision: 3 })
    expect(store.getSnapshot().error).toContain('CONFLICT')
  })

  it('surfaces a non-busy write failure immediately without retrying', async () => {
    const updateProposal = vi.fn().mockResolvedValue({ ok: false, error: { code: 'dev-workbench/revision-conflict', message: '项目清单版本已过期，请刷新后重试。' } })
    const { store } = fixture({ updateProposal } as Partial<WorkbenchRemote>)
    await store.loadWorkspace()
    await store.selectProject('a')
    await expect(store.updateProposalStatus('PROP-1', 'accepted')).resolves.toBe(false)
    expect(updateProposal).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().error).toContain('版本已过期')
  })

  it('waits out a busy project lock recorded in the collection errors instead of reporting a failure', async () => {
    // R3：宿主把项目写锁被占用记进收集结果的 errors 里（RPC 本身成功）；客户端要按结果重试，
    // 而不是把「项目正忙」当成收集失败。
    vi.useFakeTimers()
    try {
      const collect = vi.fn()
        .mockResolvedValueOnce(ok({ items: [], errors: ['项目 a 正忙（busy）：分析、保存、收集、探活或移除尚未完成，请稍后重试。'] }))
        .mockImplementation(() => ok({ items: [], errors: [] }))
      const { store } = fixture({ collect } as Partial<WorkbenchRemote>)
      await store.loadWorkspace()
      const collecting = store.collect()
      await vi.advanceTimersByTimeAsync(1500)
      await collecting
      expect(collect).toHaveBeenCalledTimes(2)
      // 重试成功后等待提示必须撤掉，否则页面会留下过时的「项目正忙」。
      expect(store.getSnapshot().notice).not.toContain('项目正忙')
      expect(store.getSnapshot().error).toBe('')
      expect(store.getSnapshot().collection?.value.errors).toEqual([])
    } finally { vi.useRealTimers() }
  })

  it('stops retrying a busy collection after eight attempts and keeps the recorded error', async () => {
    // 锁一直不放时不能无限等：最多重试 8 次，之后把宿主记录的错误如实显示出来。
    vi.useFakeTimers()
    try {
      const collect = vi.fn(() => Promise.resolve(ok({ items: [], errors: ['项目 a 正忙（busy）：分析、保存、收集、探活或移除尚未完成，请稍后重试。'] })))
      const { store } = fixture({ collect } as Partial<WorkbenchRemote>)
      await store.loadWorkspace()
      const collecting = store.collect()
      await vi.advanceTimersByTimeAsync(1200 * 8 + 200)
      await collecting
      expect(collect).toHaveBeenCalledTimes(8)
      expect(store.getSnapshot().collection?.value.errors).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  it('shares concurrent cleanup attempts without losing the retained failure diagnostic', async () => {
    const pending=deferred<Awaited<ReturnType<WorkbenchRemote['cancelFileUpload']>>>()
    const cancelFileUpload=vi.fn(()=>pending.promise);const {store}=fixture({cancelFileUpload})
    await store.loadWorkspace();const request={projectId:'a',workspaceRoot:workspace.workspaceRoot,uploadId:'upload-one'}
    const first=store.cancelFileUpload(request,'a.txt');const second=store.cancelFileUpload(request,'a.txt')
    const failures=Promise.allSettled([first,second]);pending.reject(new Error('still disconnected'));await failures
    expect(cancelFileUpload).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().pendingFileCleanups).toMatchObject([{...request,error:'still disconnected',cleaning:false}])
  })

  it('keeps early explicit navigation when the first workspace response selects a project', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['workspace']>>>()
    const { store } = fixture({ workspace: () => pending.promise })
    const loading = store.loadWorkspace()
    store.setSection('policy')
    store.setSection('analysis')
    store.setAutomationTab('scenario')
    pending.resolve({ ok: true, value: workspace })
    await loading
    expect(store.getSnapshot()).toMatchObject({filters:{projectId:'a'},sections:{agents:'policy',workspace:'analysis'},automationTab:'scenario'})
    await store.selectProject('b')
    expect(store.getSnapshot()).toMatchObject({sections:{agents:'agent-center',workspace:'projects'},automationTab:'api'})
    await store.selectProject('a')
    expect(store.getSnapshot()).toMatchObject({sections:{agents:'policy',workspace:'analysis'},automationTab:'scenario'})
  })

  it('returns to default navigation when changing workspace roots', async () => {
    let current = workspace
    const { store } = fixture({workspace: () => ok(current)})
    await store.loadWorkspace()
    store.setSection('policy')
    store.setAutomationTab('scenario')
    current = {...workspace,workspaceRoot:'D:/different-root'}
    await store.loadWorkspace(true)
    expect(store.getSnapshot()).toMatchObject({sections:{agents:'agent-center',workspace:'projects'},automationTab:'api'})
  })

  it('remembers each project inner tabs and refuses rerun when its original environment was deleted', async () => {
    const { store } = fixture();await store.loadWorkspace()
    store.setSection('files');store.setSection('analysis');store.setAutomationTab('scenario')
    await store.selectProject('b')
    // Work 与 Project 合成一个域后只有一个记录位：切项目回到该域首屏，其余域各记各的。
    expect(store.getSnapshot()).toMatchObject({sections:{workspace:'projects',agents:'agent-center',settings:'config'},automationTab:'api'})
    await store.selectProject('a')
    expect(store.getSnapshot()).toMatchObject({sections:{workspace:'analysis'},automationTab:'scenario'})
    store.prepareRerun({...passingTask(),env:'deleted',errors:[],state:'failed'})
    expect(store.getSnapshot().error).toContain('deleted')
    expect(store.getSnapshot().selection).toBe('selected')
  })
  it('invalidates execution evidence after environment save and ignores delayed old file lists', async () => {
    const pending=deferred<Awaited<ReturnType<WorkbenchRemote['files']>>>()
    const environment={projectId:'a',defaultEnv:'test',revision:'two',environments:[{id:'test',address:'',isDefault:true,error:'',revision:'env-two'}]}
    const {store}=fixture({files:()=>pending.promise,environmentOperation:()=>ok(environment)})
    await store.loadWorkspace();await store.collect();store.selectNodes(['old']);await store.check(false).catch(()=>{})
    const old=store.listFiles();await store.environmentOperation({projectId:'a',operation:'save',id:'test',raw:'{}',expectedRevision:'one'})
    expect(store.getSnapshot().collection).toBeUndefined();expect(store.getSnapshot().selected).toEqual([])
    await store.selectProject('b');pending.resolve({ok:true,value:{projectId:'a',files:[],maxFileBytes:20*1024*1024,maxChunkBytes:256*1024}});await old
    expect(store.getSnapshot().files).toBeUndefined()
  })
  it('does not cache a file list that finished after the file mutation invalidated it', async () => {
    const pending=deferred<Awaited<ReturnType<WorkbenchRemote['files']>>>()
    const fresh={projectId:'a',files:[],maxFileBytes:20*1024*1024,maxChunkBytes:256*1024};let reads=0
    const {store}=fixture({files:()=>++reads===1?pending.promise:ok(fresh),deleteFile:()=>ok(fresh)})
    await store.loadWorkspace();const old=store.listFiles()
    await store.deleteFile({projectId:'a',name:'old.txt',expectedRevision:'one'})
    pending.resolve({ok:true,value:{...fresh,files:[{name:'old.txt',type:'text/plain',size:1,mtime:'',revision:'one'}]}});await old
    await store.listFiles()
    expect(reads).toBe(2);expect(store.getSnapshot().files?.files).toEqual([])
  })
  it('keeps a newer environment save loading when an old save fails after leaving and returning', async () => {
    const old=deferred<Awaited<ReturnType<WorkbenchRemote['environmentOperation']>>>()
    const newer=deferred<Awaited<ReturnType<WorkbenchRemote['environmentOperation']>>>()
    let saves=0;const {store}=fixture({environmentOperation:()=>++saves===1?old.promise:newer.promise})
    await store.loadWorkspace();const request={projectId:'a',operation:'save' as const,id:'test',raw:'{}',expectedRevision:'one'}
    const previous=store.environmentOperation(request);await store.selectProject('b');await store.selectProject('a')
    const current=store.environmentOperation(request);old.reject(new Error('old save failed'));await previous
    expect(store.getSnapshot().loading).toContain('environment-operation')
    newer.resolve({ok:true,value:{projectId:'a',defaultEnv:'test',revision:'two',environments:[{id:'test',address:'',isDefault:true,error:'',revision:'two'}]}});await current
    expect(store.getSnapshot().loading).not.toContain('environment-operation')
  })
  it('sends the captured workspace for file and environment requests', async () => {
    const files=vi.fn(()=>ok({projectId:'a',files:[],maxFileBytes:20*1024*1024,maxChunkBytes:256*1024}))
    const environments=vi.fn(()=>ok({projectId:'a',defaultEnv:'test',revision:'one',environments:[]}))
    const environmentDocument=vi.fn(()=>ok({projectId:'a',id:'test',path:'env-test.yaml',raw:'{}',dataJson:'{}',error:'',revision:'one',defaultEnv:'test'}))
    const deleteFile=vi.fn(()=>files())
    const environmentOperation=vi.fn(()=>environments())
    const {store}=fixture({files,environments,environmentDocument,deleteFile,environmentOperation})
    await store.loadWorkspace();await store.listFiles();await store.loadEnvironments();await store.environmentDocument('a','test')
    expect(files).toHaveBeenCalledWith('a',workspace.workspaceRoot)
    expect(environments).toHaveBeenCalledWith('a',workspace.workspaceRoot)
    expect(environmentDocument).toHaveBeenCalledWith('a','test',workspace.workspaceRoot)
    await store.deleteFile({projectId:'a',name:'a.txt',expectedRevision:'one'})
    expect(deleteFile).toHaveBeenCalledWith(expect.objectContaining({workspaceRoot:workspace.workspaceRoot}))
    await store.environmentOperation({projectId:'a',operation:'save',id:'test',raw:'{}',expectedRevision:'one'})
    expect(environmentOperation).toHaveBeenCalledWith(expect.objectContaining({workspaceRoot:workspace.workspaceRoot}))
  })
  it('scans the selected source read-only and ignores a late response for an older path', async () => {
    const first = deferred<Awaited<ReturnType<WorkbenchRemote['inspectProjectInit']>>>()
    const second = deferred<Awaited<ReturnType<WorkbenchRemote['inspectProjectInit']>>>()
    const inspectProjectInit = vi.fn(({ sourcePath }: { sourcePath?: string }) => sourcePath === 'C:/first' ? first.promise : second.promise)
    const { store } = fixture({ inspectProjectInit })
    await store.loadWorkspace(); store.openProjectInit(); store.updateProjectDialog({ source: 'existing', path: 'C:/first' })
    const earlier = store.scanProjectSource()
    store.updateProjectDialog({ path: 'C:/second' }); const later = store.scanProjectSource()
    second.resolve({ ok: true, value: { configured: true, workspaceRoot: workspace.workspaceRoot, expectedRevision: 'workspace-1', projects: [], warnings: [], source: initScan({ path: 'C:/second', projectId: 'second' }) } }); await later
    first.resolve({ ok: true, value: { configured: true, workspaceRoot: workspace.workspaceRoot, expectedRevision: 'workspace-1', projects: [], warnings: [], source: initScan({ path: 'C:/first', projectId: 'first' }) } }); await earlier
    expect(store.getSnapshot().projectDialog).toMatchObject({ path: 'C:/second', scan: { path: 'C:/second', projectId: 'second' } })
    expect(store.getSnapshot().loading).not.toContain('project-scan')
  })
  it('restores the same initialization draft after a page reload', async () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    const first = fixture().store
    await first.loadWorkspace()
    first.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'existing', brief: '接入已有项目', path: 'C:/legacy', remoteUrl: '', branch: '', assetsDir: '' })
    expect(first.hasPersistedProjectInitSession('session-1')).toBe(true)

    const second = fixture({ getProjectInitStatus: () => ok(initStatus()) }).store
    await second.loadWorkspace()
    expect(second.getSnapshot().projectInit).toBeUndefined()
    expect(second.restoreProjectInitSession('session-1')).toBe(true)
    expect(second.getSnapshot().projectInit).toMatchObject({
      initId: 'init-1',
      sessionId: 'session-1',
      workspaceRoot: workspace.workspaceRoot,
      source: 'existing',
      brief: '接入已有项目',
      path: 'C:/legacy',
    })
    await second.refreshProjectInit('init-1')
    expect(second.getSnapshot().projectInit?.status?.plan?.planDigest).toBe('digest-1')
  })
  it('restores the selected repository acquisition and local code directory after reload', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const first = fixture().store
    await first.loadWorkspace()
    first.startProjectInitSession({initId:'init-source',sessionId:'session-source',workspaceRoot:workspace.workspaceRoot,source:'repository',brief:'',path:'C:/demo',remoteUrl:'',branch:'',assetsDir:'C:/demo/workspace',localCodePath:'C:/demo/code',codeSource:'local',assetSource:'preserve',gitTopology:'preserve'})
    const reloaded=fixture().store
    await reloaded.loadWorkspace()
    expect(reloaded.restoreProjectInitSession('session-source')).toBe(true)
    expect(reloaded.getSnapshot().projectInit).toMatchObject({localCodePath:'C:/demo/code',codeSource:'local',assetSource:'preserve',gitTopology:'preserve'})
  })
  it('lists saved initializations only in the selected workspace and reopens exactly the one clicked', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const first = fixture().store
    await first.loadWorkspace()
    const context = { workspaceRoot: workspace.workspaceRoot, source: 'unified' as const, path: '', remoteUrl: '', branch: '', assetsDir: '' }
    first.startProjectInitSession({ ...context, initId: 'a', sessionId: 'one', brief: '旧登录' })
    first.startProjectInitSession({ ...context, initId: 'b', sessionId: 'two', brief: '待办清单 Demo', suggestedName: '待办清单 Demo' })
    first.startProjectInitSession({ ...context, initId: 'c', sessionId: 'other', workspaceRoot: 'D:/other-workspace', brief: '其他工作区' })
    const reloaded = fixture().store
    const opener = vi.fn()
    reloaded.setProjectInitOpener(opener)
    await reloaded.loadWorkspace()
    expect(reloaded.getSnapshot().projectInit).toBeUndefined()
    expect(reloaded.savedProjectInitializations().map(row => row.sessionId)).toEqual(['two', 'one'])
    expect(opener).not.toHaveBeenCalled()
    reloaded.openProjectInitSession('other')
    expect(opener).not.toHaveBeenCalled()
    reloaded.openProjectInitSession('two')
    expect(opener.mock.calls).toEqual([['two']])
    expect(reloaded.getSnapshot().projectInit?.initId).toBe('b')
  })
  it('does not restore a missing, corrupt or cross-workspace initialization record', async () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    const first = fixture().store
    await first.loadWorkspace()
    first.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建项目', path: '', remoteUrl: '', branch: '', assetsDir: '' })

    const missing = fixture().store
    await missing.loadWorkspace()
    expect(missing.hasPersistedProjectInitSession('session-2')).toBe(false)
    expect(missing.restoreProjectInitSession('session-2')).toBe(false)

    storage.setItem('dsh-dev-workbench.project-init.v1:session-3', '{broken')
    expect(missing.hasPersistedProjectInitSession('session-3')).toBe(false)
    expect(missing.restoreProjectInitSession('session-3')).toBe(false)

    const otherWorkspace: WorkspaceView = { ...workspace, workspaceRoot: 'D:/other workspace', revision: 'workspace-2' }
    const other = fixture({ workspace: () => ok(otherWorkspace) }).store
    await other.loadWorkspace()
    expect(other.hasPersistedProjectInitSession('session-1')).toBe(true)
    expect(other.restoreProjectInitSession('session-1')).toBe(false)
    expect(other.getSnapshot().projectInit).toBeUndefined()
  })
  it('keeps the current initialization session working when local storage is unavailable', async () => {
    vi.stubGlobal('localStorage', undefined)
    const { store } = fixture()
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建项目', path: '', remoteUrl: '', branch: '', assetsDir: '' })
    expect(store.hasPersistedProjectInitSession('session-1')).toBe(false)
    expect(store.savedProjectInitializations().map(row => row.sessionId)).toEqual(['session-1'])
    expect(store.getSnapshot().projectInit).toMatchObject({ initId: 'init-1', sessionId: 'session-1' })
  })
  it('starts and reopens one native initialization session without creating another init ID', async () => {
    const { store } = fixture(); const opener = vi.fn(); store.setProjectInitOpener(opener)
    await store.loadWorkspace(); store.openProjectInit()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    store.openProjectInitSession(); store.openProjectInitSession()
    expect(opener.mock.calls).toEqual([['session-1'], ['session-1'], ['session-1']])
    expect(store.getSnapshot().projectInit).toMatchObject({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', executing: false })
    expect(store.getSnapshot().projectDialog).toBeUndefined()
  })
  it('merges structured plan edits locally and blocks execution until re-frozen', async () => {
    const executeProjectInit = vi.fn(() => ok(initResult()))
    const prepareProjectInit = vi.fn()
    const { store } = fixture({ executeProjectInit, getProjectInitStatus: () => ok(initStatus()), prepareProjectInit })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')

    store.editProjectInitPlan('init-1', { name: '本地项目名', requirementDraft: { title: '本地需求标题' } })
    expect(store.getSnapshot().projectInit).toMatchObject({
      planEditsDirty: true,
      planEdits: {
        name: '本地项目名',
        requirementDraft: {
          title: '本地需求标题',
          description: initDraft().requirementDraft.description,
          acceptance: initDraft().requirementDraft.acceptance,
        },
      },
    })
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(false)
    expect(executeProjectInit).not.toHaveBeenCalled()
    expect(prepareProjectInit).not.toHaveBeenCalled()

    store.resetProjectInitPlanEdits('init-1')
    expect(store.getSnapshot().projectInit).toMatchObject({ planEdits: undefined, planEditsDirty: false })
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(true)
    expect(executeProjectInit).toHaveBeenCalledTimes(1)
    expect(prepareProjectInit).not.toHaveBeenCalled()
  })
  it('applies structured plan edits by re-freezing with the current revision', async () => {
    const editedDraft = initDraft({ name: '本地项目名', requirementDraft: { ...initDraft().requirementDraft, title: '本地需求标题' } })
    const editedPlan = initPlan({ planDigest: 'digest-2', draft: editedDraft })
    let prepared = false
    const prepareProjectInit = vi.fn(() => {
      prepared = true
      return ok({
        initId: 'init-1', planDigest: 'digest-2', expectedRevision: 'workspace-1', plan: editedPlan,
        draft: editedDraft, detected: editedPlan.detected, warnings: [], blockingIssues: [],
        mode: 'unified' as const, projectId: 'new-project', state: 'prepared',
      })
    })
    const getProjectInitStatus = vi.fn(() => ok(prepared ? initStatus({ plan: editedPlan, planDigest: 'digest-2' }) : initStatus()))
    const executeProjectInit = vi.fn(() => ok(initResult()))
    const { store } = fixture({ prepareProjectInit, getProjectInitStatus, executeProjectInit })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')

    store.editProjectInitPlan('init-1', { name: '本地项目名', requirementDraft: { title: '本地需求标题' } })
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(false)
    expect(prepareProjectInit).not.toHaveBeenCalled()

    expect(await store.applyProjectInitPlanEdits('init-1')).toBe(true)
    expect(prepareProjectInit).toHaveBeenCalledWith({
      workspaceRoot: workspace.workspaceRoot,
      initId: 'init-1',
      expectedRevision: 'workspace-1',
      draft: expect.objectContaining({
        mode: 'unified',
        name: '本地项目名',
        requirementDraft: expect.objectContaining({
          title: '本地需求标题',
          description: initDraft().requirementDraft.description,
        }),
      }),
    })
    // 只提交界面可编辑字段，冻结计划里的派生路径不能覆盖用户的修改。
    expect(prepareProjectInit.mock.calls[0][0].draft).not.toHaveProperty('sourcePath')
    expect(prepareProjectInit.mock.calls[0][0].draft).not.toHaveProperty('manifestPath')
    expect(store.getSnapshot().projectInit).toMatchObject({
      planEdits: undefined,
      planEditsDirty: false,
      status: { planDigest: 'digest-2', plan: { draft: { name: '本地项目名' } } },
    })
    expect(await store.executeProjectInit('init-1', 'digest-2', 'workspace-1')).toBe(true)
    expect(executeProjectInit).toHaveBeenCalledTimes(1)
  })
  it('keeps edited draft and surfaces the re-freeze error when apply fails', async () => {
    const prepareProjectInit = vi.fn(() => Promise.reject(new Error('工作区版本已变化，请刷新后重新准备初始化计划')))
    const { store } = fixture({ prepareProjectInit, getProjectInitStatus: () => ok(initStatus()) })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')
    store.editProjectInitPlan('init-1', { projectGit: 'skip' })

    expect(await store.applyProjectInitPlanEdits('init-1')).toBe(false)
    expect(store.getSnapshot().projectInit).toMatchObject({
      planEditsDirty: true,
      planEdits: { projectGit: 'skip' },
      error: '工作区版本已变化，请刷新后重新准备初始化计划',
      executing: false,
    })
  })
  it('clears dirty state when edited fields return to their frozen values', async () => {
    const { store } = fixture({ getProjectInitStatus: () => ok(initStatus()) })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')

    store.editProjectInitPlan('init-1', { name: '临时名称' })
    expect(store.getSnapshot().projectInit?.planEditsDirty).toBe(true)
    store.editProjectInitPlan('init-1', { name: initDraft().name })
    expect(store.getSnapshot().projectInit).toMatchObject({ planEditsDirty: false })
  })
  it('drops local edits when Agent freezes a new plan digest', async () => {
    const newPlan = initPlan({ planDigest: 'digest-2', draft: initDraft({ name: 'Agent 新方案' }) })
    const getProjectInitStatus = vi.fn()
      .mockResolvedValueOnce(ok(initStatus()))
      .mockResolvedValueOnce(ok(initStatus({ plan: newPlan, planDigest: 'digest-2' })))
    const { store } = fixture({ getProjectInitStatus })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')
    store.editProjectInitPlan('init-1', { name: '未冻结修改' })

    await store.refreshProjectInit('init-1')
    expect(store.getSnapshot().projectInit).toMatchObject({ planEdits: undefined, planEditsDirty: false, status: { planDigest: 'digest-2', plan: { draft: { name: 'Agent 新方案' } } } })
  })
  it('executes exactly once, sends the frozen plan proof and refreshes only after registration', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['executeProjectInit']>>>()
    const row = { id: 'new-project', name: '新项目', path: 'C:/workspace/new-project/workspace' }
    let phase: 'prepared' | 'completed' = 'prepared'; let workspaceReads = 0
    const executeProjectInit = vi.fn(() => { phase = 'completed'; return pending.promise })
    const getProjectInitStatus = vi.fn(() => ok(phase === 'prepared' ? initStatus() : initStatus({ state: 'completed', stage: 'completed', result: initResult() })))
    const { store } = fixture({
      workspace: () => { workspaceReads++; return ok(phase === 'prepared' ? workspace : { ...workspace, revision: 'workspace-2', projects: [...workspace.projects, row] }) },
      project: id => ok({ ...project('a'), project: id === row.id ? row : workspace.projects[0] }),
      getProjectInitStatus,
      executeProjectInit,
    })
    await store.loadWorkspace(); store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: row.path })
    await store.refreshProjectInit('init-1')
    const first = store.executeProjectInit('init-1', 'digest-1', 'workspace-1')
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(false)
    expect(executeProjectInit).toHaveBeenCalledTimes(1)
    pending.resolve({ ok: true, value: initResult() })
    expect(await first).toBe(true)
    expect(executeProjectInit).toHaveBeenCalledWith({ workspaceRoot: workspace.workspaceRoot, initId: 'init-1', planDigest: 'digest-1', expectedRevision: 'workspace-1', idempotencyKey: 'init-1:digest-1' })
    expect(workspaceReads).toBe(2)
    expect(store.getSnapshot()).toMatchObject({ workspace: { revision: 'workspace-2' }, filters: { projectId: 'new-project' }, projectInit: { executing: false, registeredDuringSession: true, status: { state: 'completed', result: { registered: true } } } })
    store.consumeRegisteredProjectNavigation('init-1', 'wrong-project')
    expect(store.getSnapshot().projectInit?.registeredDuringSession).toBe(true)
    store.consumeRegisteredProjectNavigation('init-1', 'new-project')
    expect(store.getSnapshot().projectInit?.registeredDuringSession).toBe(false)
    await store.refreshProjectInit('init-1')
    expect(store.getSnapshot().projectInit?.registeredDuringSession).toBe(false)
  })
  it('invalidates the frozen plan after adjustment and waits for a new digest before execution', async () => {
    const executeProjectInit = vi.fn(() => ok(initResult()))
    const getProjectInitStatus = vi.fn()
      .mockResolvedValueOnce(ok(initStatus()))
      .mockResolvedValueOnce(ok(initStatus()))
      .mockResolvedValueOnce(ok(initStatus({ planDigest: 'digest-2' })))
      .mockResolvedValue(ok(initStatus({ state: 'completed', stage: 'completed', planDigest: 'digest-2', result: initResult() })))
    const { store } = fixture({ executeProjectInit, getProjectInitStatus })
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/workspace/new-project/workspace' })
    await store.refreshProjectInit('init-1')
    store.invalidateProjectInitPlan('init-1')
    await store.refreshProjectInit('init-1')
    expect(store.getSnapshot().projectInit?.planInvalidated).toBe(true)
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(false)
    expect(executeProjectInit).not.toHaveBeenCalled()
    await store.refreshProjectInit('init-1')
    expect(store.getSnapshot().projectInit?.planInvalidated).toBe(false)
    expect(await store.executeProjectInit('init-1', 'digest-2', 'workspace-1')).toBe(true)
    expect(executeProjectInit).toHaveBeenCalledTimes(1)
  })
  it('does not refresh the workspace for a completed status that was not registered', async () => {
    let workspaceReads = 0
    const { store } = fixture({
      workspace: () => { workspaceReads++; return ok(workspace) },
      getProjectInitStatus: () => ok(initStatus({ state: 'completed', stage: 'completed', result: initResult({ registered: false, state: 'failed', errors: ['分支不存在'] }) })),
    })
    await store.loadWorkspace(); store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'existing', brief: '接入已有项目', path: 'C:/legacy', remoteUrl: '', branch: '', assetsDir: '' })
    await store.refreshProjectInit('init-1')
    expect(workspaceReads).toBe(1)
    expect(store.getSnapshot().filters.projectId).toBe('a')
    expect(store.getSnapshot().projectInit?.status?.result).toMatchObject({ registered: false, state: 'failed' })
  })
  it('keeps a failed initialization unregistered and preserves the failed status', async () => {
    let workspaceReads = 0
    const executeProjectInit = vi.fn().mockRejectedValue(new Error('认证失败'))
    const { store } = fixture({
      workspace: () => { workspaceReads++; return ok(workspace) },
      getProjectInitStatus: () => ok(initStatus({ state: 'failed', stage: '获取代码', error: '认证失败', result: initResult({ state: 'failed', registered: false, errors: ['认证失败'] }) })),
      executeProjectInit,
    })
    await store.loadWorkspace(); store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'remote-code-separate-docs', brief: 'clone 私有代码', path: '', remoteUrl: 'https://example.test/private.git', branch: 'main', assetsDir: '' })
    await store.refreshProjectInit('init-1')
    expect(await store.executeProjectInit('init-1', 'digest-1', 'workspace-1')).toBe(false)
    expect(executeProjectInit).not.toHaveBeenCalled()
    expect(store.getSnapshot().projectInit).toMatchObject({ executing: false, status: { state: 'failed', stage: '获取代码', result: { registered: false } } })
    expect(store.getSnapshot().workspace?.projects.map(item => item.id)).toEqual(['a', 'b'])
    expect(workspaceReads).toBe(1)
  })
  it('cancels the current initialization with the workspace and init ID', async () => {
    const cancelProjectInit = vi.fn(() => ok(initStatus({ state: 'cancelled', stage: 'cancelled', cancelRequested: true })))
    const { store } = fixture({ cancelProjectInit })
    await store.loadWorkspace(); store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: workspace.workspaceRoot, source: 'unified', brief: '新建项目', path: '', remoteUrl: '', branch: '', assetsDir: '' })
    await store.cancelProjectInit('init-1')
    expect(cancelProjectInit).toHaveBeenCalledWith({ workspaceRoot: workspace.workspaceRoot, initId: 'init-1' })
    expect(store.getSnapshot().projectInit?.status).toMatchObject({ state: 'cancelled', cancelRequested: true })
  })
  it('removes the last registration and ignores old asset, collection and task responses', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['assets']>>>()
    const { store } = fixture({ workspace: () => ok({ ...workspace, projects: [workspace.projects[0]] }), assets: () => pending.promise, removeProject: () => ok({ ...workspace, revision: 'workspace-2', projects: [] }), stop: () => ok(passingTask()) })
    await store.loadWorkspace(); store.selectNodes(['old.py::test_old']); store.saveEditorDraft('scenario', { title: 'removed draft' }); const oldAssets = store.loadAssets()
    store.openProjectDialog('remove'); expect(await store.removeProject()).toBe(true)
    pending.resolve({ ok: true, value: assets('a') }); await oldAssets; await store.stop('late-task')
    expect(store.getSnapshot()).toMatchObject({ filters: { projectId: '' }, selected: [], overviewProjectIds: [], logs: { text: '' } })
    for (const key of ['project', 'assets', 'collection', 'automation', 'impact', 'history', 'artifact', 'projectDialog', 'task', 'hostTask']) expect(store.getSnapshot()[key as keyof ReturnType<typeof store.getSnapshot>]).toBeUndefined()
    expect(store.editorDraft('scenario', null)).toBeNull()
  })
  it('drops the aggregated cockpit snapshot as soon as a project registration is removed', async () => {
    const { store, calls } = fixture({ removeProject: () => ok({ ...workspace, revision: 'workspace-2', projects: [workspace.projects[1]] }) })
    await store.loadWorkspace(); await store.loadCockpit()
    expect(store.getSnapshot().cockpit).toBeDefined()
    store.openProjectDialog('remove'); expect(await store.removeProject()).toBe(true)
    // 移除后旧汇总里仍有被移除项目：必须清空，下一次进入驾驶舱重新汇总。
    expect(store.getSnapshot().cockpit).toBeUndefined()
    await store.loadCockpit()
    expect(calls.cockpit).toBe(2)
    expect(store.getSnapshot().cockpit).toBeDefined()
  })
  it('drops the stale cockpit snapshot when the workspace revision changes under the same root', async () => {
    let revision = 'workspace-1'
    const { store } = fixture({ workspace: () => ok({ ...workspace, revision }) })
    await store.loadWorkspace(); await store.loadCockpit()
    expect(store.getSnapshot().cockpit).toBeDefined()
    revision = 'workspace-2'
    await store.loadWorkspace(true)
    expect(store.getSnapshot().cockpit).toBeUndefined()
  })
  it('removes one project while retaining the next project filters and editor drafts', async () => {
    const { store } = fixture({ removeProject: () => ok({ ...workspace, projects: [workspace.projects[1]], revision: 'workspace-2' }) })
    await store.loadWorkspace(); await store.selectProject('b'); store.updateFilters({ keyword: 'orders' }); store.setViewFilter('requirements', { query: 'orders' }); store.saveEditorDraft('scenario', { title: 'keep me' })
    await store.selectProject('a'); store.openProjectDialog('remove'); await store.removeProject()
    expect(store.getSnapshot().filters).toMatchObject({ projectId: 'b', keyword: 'orders' }); expect(store.viewFilter('requirements').query).toBe('orders'); expect(store.editorDraft('scenario', null)).toEqual({ title: 'keep me' })
    expect(store.getSnapshot().overviewProjectIds).toEqual(['b'])
  })
  it('defaults to registration-only removal and never sends deleteFiles', async () => {
    const calls: unknown[] = []
    const { store } = fixture({ removeProject: request => { calls.push(request); return ok({ ...workspace, projects: [workspace.projects[1]], revision: 'workspace-2' }) } })
    await store.loadWorkspace(); store.openProjectDialog('remove')
    expect(store.getSnapshot().projectDialog?.deleteFiles).toBe(false)
    expect(await store.removeProject()).toBe(true)
    expect(calls).toHaveLength(1)
    expect((calls[0] as { deleteFiles?: boolean }).deleteFiles).toBe(false)
    expect(store.getSnapshot().notice).toContain('全部项目文件')
    expect(store.getSnapshot().noticeTone).toBe('success')
  })
  it('sends deleteFiles only when the operator ticks the destructive option', async () => {
    const calls: unknown[] = []
    const { store } = fixture({ removeProject: request => { calls.push(request); return ok({ ...workspace, projects: [workspace.projects[1]], revision: 'workspace-2', deleted: true }) } })
    await store.loadWorkspace(); store.openProjectDialog('remove')
    store.updateProjectDialog({ deleteFiles: true })
    expect(await store.removeProject()).toBe(true)
    expect((calls[0] as { deleteFiles?: boolean }).deleteFiles).toBe(true)
    expect(store.getSnapshot().notice).toContain('本地项目目录已删除')
    expect(store.getSnapshot().noticeTone).toBe('warning')
  })
  it('keeps the destructive option off for every newly opened removal dialog', async () => {
    const { store } = fixture()
    await store.loadWorkspace(); store.openProjectDialog('remove'); store.updateProjectDialog({ deleteFiles: true })
    store.closeProjectDialog(); store.openProjectDialog('remove')
    expect(store.getSnapshot().projectDialog?.deleteFiles).toBe(false)
  })
  it('removes the project named by the dialog without switching the current project', async () => {
    const calls: unknown[] = []
    const { store } = fixture({ removeProject: request => { calls.push(request); return ok({ ...workspace, projects: [workspace.projects[0]], revision: 'workspace-2' }) } })
    await store.loadWorkspace()
    expect(store.getSnapshot().filters.projectId).toBe('a')
    // 行内移除：弹窗携带目标项目，当前项目保持不变。
    store.openProjectDialog('remove', 'b')
    expect(store.getSnapshot().projectDialog?.projectId).toBe('b')
    expect(await store.removeProject()).toBe(true)
    expect((calls[0] as { projectId?: string }).projectId).toBe('b')
    expect(store.getSnapshot().filters.projectId).toBe('a')
  })
  it('refuses a removal dialog for a project that is not registered', async () => {
    const { store } = fixture(); await store.loadWorkspace()
    store.openProjectDialog('remove', 'missing')
    expect(store.getSnapshot().projectDialog).toBeUndefined()
  })
  it('does not restore an old command or notice when a delayed start response belongs to a removed project', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['start']>>>()
    const { store } = fixture({ start: () => pending.promise, removeProject: () => ok({ ...workspace, projects: [workspace.projects[1]], revision: 'workspace-2' }) })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all'); const oldStart = store.start()
    store.openProjectDialog('remove'); await store.removeProject(); pending.resolve({ ok: true, value: passingTask() }); await oldStart
    expect(store.getSnapshot().preview).toBeUndefined(); expect(store.getSnapshot().task).toBeUndefined(); expect(store.getSnapshot().notice).toContain('全部项目文件')
  })
  it('surfaces busy or stale workspace errors without discarding the project or removal dialog', async () => {
    const { store } = fixture({ removeProject: () => Promise.reject(new Error('项目正在分析；工作区版本已变化，请刷新。')) })
    await store.loadWorkspace(); store.openProjectDialog('remove'); expect(await store.removeProject()).toBe(false)
    expect(store.getSnapshot().filters.projectId).toBe('a'); expect(store.getSnapshot().projectDialog?.mode).toBe('remove'); expect(store.getSnapshot().error).toContain('正在分析')
  })
  it('does not revive an earlier workspace read after a successful project mutation', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['workspace']>>>()
    let reads = 0
    const { store } = fixture({ workspace: () => ++reads === 1 ? ok(workspace) : pending.promise, removeProject: () => ok({ ...workspace, projects: [workspace.projects[1]], revision: 'workspace-2' }) })
    await store.loadWorkspace(); const old = store.loadWorkspace(true); store.openProjectDialog('remove'); await store.removeProject()
    pending.resolve({ ok: true, value: workspace }); await old
    expect(store.getSnapshot().workspace?.projects.map(row => row.id)).toEqual(['b']); expect(store.getSnapshot().workspace?.revision).toBe('workspace-2')
  })
  it('ignores a mutation response after the configured workspace changes', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['removeProject']>>>()
    let current = workspace
    const { store } = fixture({ workspace: () => ok(current), removeProject: () => pending.promise })
    await store.loadWorkspace(); store.openProjectDialog('remove'); const old = store.removeProject()
    current = { ...workspace, workspaceRoot: 'C:/another workspace', revision: 'other-1' }; await store.loadWorkspace(true)
    pending.resolve({ ok: true, value: { ...workspace, projects: [], revision: 'workspace-2' } }); expect(await old).toBe(false)
    expect(store.getSnapshot().workspace?.workspaceRoot).toBe(current.workspaceRoot); expect(store.getSnapshot().filters.projectId).toBe('a')
  })
  it('restores each project module filters after switching and clears execution selection', async () => {
    const { store } = fixture(); await store.loadWorkspace()
    store.setViewFilter('requirements', { query: 'login', module: 'auth' }); store.selectNodes(['old.py::test_old'])
    await store.selectProject('b'); store.setViewFilter('requirements', { query: 'order' })
    expect(store.getSnapshot().selected).toEqual([])
    await store.selectProject('a')
    expect(store.viewFilter('requirements')).toMatchObject({ query: 'login', module: 'auth' })
  })
  it('keeps the previous project context when a project switch fails', async () => {
    // 需求 4.1：切换失败必须退回原项目上下文，不能让人停在半空的项目上下文里。
    const { store } = fixture({ project: id => id === 'b' ? Promise.reject(new Error('项目 b 读取失败')) : ok(project(id)) })
    await store.loadWorkspace(); await store.loadAssets()
    expect(store.getSnapshot().filters.projectId).toBe('a')
    await store.selectProject('b')
    expect(store.getSnapshot().error).toContain('读取失败')
    expect(store.getSnapshot().filters.projectId).toBe('a')
    expect(store.getSnapshot().project?.project.id).toBe('a')
    expect(store.getSnapshot().assets?.projectId).toBe('a')
  })
  it('converges the dashboard selection onto the registered projects the overview returned', async () => {
    const counts = (functionalCases: number) => ({ requirements: functionalCases, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases, automationCases: 0, implementedCases: 0, openDefects: 0 })
    const overview = (projectIds: string[], ignoredProjectIds: string[] = []) => ({ projectIds, ignoredProjectIds, projects: projectIds.map(id => ({ project: workspace.projects.find(row => row.id === id)!, summary: counts(projectIds.length), errors: [], warnings: [] })), summary: counts(projectIds.length), generatedAt: '', errors: [] })
    const requests: string[][] = []
    const { store } = fixture({ overview: request => { requests.push(request.projectIds); return ok(overview(['a'])) } })
    // 'b' is still in the cached workspace list but the Host registers it nowhere, so the
    // overview drops it; the selection must follow instead of re-requesting it forever.
    await store.loadWorkspace(); store.setOverviewProjects(['a', 'b'])
    await store.loadOverview()
    expect(requests).toEqual([['a', 'b']])
    expect(store.getSnapshot().overviewProjectIds).toEqual(['a'])
    expect(store.getSnapshot().overview?.projectIds).toEqual(['a'])
  })
  it('reloads every open dashboard, automation and impact view after refresh', async () => {
    const counts = (functionalCases: number) => ({ requirements: functionalCases, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases, automationCases: 0, implementedCases: 0, openDefects: 0 })
    const automation = (revision: string) => ({ projectId: 'a', apis: [], apiCases: [], scenarios: [], revision, errors: [], warnings: [] })
    const impact = (revision: string) => ({ projectId: 'a', source: { url: '', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' }, mappings: [], analyses: [], plans: [], cursor: '', lastAttemptAt: '', lastSuccessAt: '', lastError: '', revision, errors: [], warnings: [] })
    const overview = (generatedAt: string) => ({ projectIds: ['a'], ignoredProjectIds: [], projects: [{ project: workspace.projects[0], summary: counts(1), errors: [], warnings: [] }], summary: counts(1), generatedAt, errors: [] })
    const calls = { automation: 0, impact: 0, overview: 0, assets: 0, cockpit: 0 }
    const { store } = fixture({
      assets: id => ok({ ...assets(id), generatedAt: `assets-${++calls.assets}` }),
      automation: () => ok(automation(`automation-${++calls.automation}`)),
      impact: () => ok(impact(`impact-${++calls.impact}`)),
      overview: () => ok(overview(`overview-${++calls.overview}`)),
      cockpit: () => ok({ ...cockpitView(), generatedAt: `cockpit-${++calls.cockpit}` }),
    })
    await store.loadWorkspace(); store.setOverviewProjects(['a'])
    await Promise.all([store.loadOverview(), store.loadAutomation(), store.loadImpact()])
    const reselected = { ...calls }
    await store.selectProject('a')
    expect(calls).toEqual(reselected)
    expect(store.getSnapshot()).toMatchObject({ automation: { revision: `automation-${calls.automation}` }, impact: { revision: `impact-${calls.impact}` } })
    const before = { ...calls }
    await store.refresh()
    // 驾驶舱是工作区级汇总：即使当前没有选中项目也要随「刷新资产」重读一次。
    expect(calls).toEqual({ automation: before.automation + 1, impact: before.impact + 1, overview: before.overview + 1, assets: before.assets + 1, cockpit: before.cockpit + 1 })
    expect(store.getSnapshot()).toMatchObject({
      assets: { generatedAt: `assets-${calls.assets}` },
      automation: { revision: `automation-${calls.automation}` },
      impact: { revision: `impact-${calls.impact}` },
      overview: { generatedAt: `overview-${calls.overview}` },
    })
  })
  it('keeps dashboard project selection independent from the single project context', async () => {
    const { store } = fixture(); await store.loadWorkspace()
    store.setOverviewProjects(['a', 'b']); await store.selectProject('b')
    expect(store.getSnapshot().overviewProjectIds).toEqual(['a', 'b'])
    store.setOverviewProjects(['a'])
    expect(store.getSnapshot().filters.projectId).toBe('b')
  })
  it('ignores an automation response that belongs to the previous project', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['automation']>>>()
    const view = (projectId: string) => ({ projectId, apis: [], apiCases: [], scenarios: [], revision: '', errors: [], warnings: [] })
    const { store } = fixture({ automation: projectId => projectId === 'a' ? pending.promise : ok(view(projectId)) })
    await store.loadWorkspace(); const old = store.loadAutomation(); await store.selectProject('b'); await store.loadAutomation()
    pending.resolve({ ok: true, value: view('a') }); await old
    expect(store.getSnapshot().automation?.projectId).toBe('b')
  })
  it('replaces the project asset snapshot after functional case review', async () => {
    const reviewedAssets = { ...assets('a'), functionalCases: [{ caseId: 'FUNC-1', title: 'login', module: 'auth', suite: 'functional', priority: 'P1', preconditions: '', steps: '', expected: '', stage: 'design', status: 'ready', source: 'cases.csv', implemented: false, reviewed: true }] }
    const { store } = fixture({ reviewFunctionalCases: request => { expect(request).toMatchObject({ projectId: 'a', caseIds: ['FUNC-1'], reviewed: true }); return ok(reviewedAssets) } })
    await store.loadWorkspace(); expect(await store.reviewFunctional(['FUNC-1'], true)).toBe(true)
    expect(store.getSnapshot().assets?.functionalCases[0].reviewed).toBe(true)
    expect(store.getSnapshot().notice).toContain('已标记完成评审')
  })
  it('creates a proposal draft then drops the cached asset snapshot', async () => {
    const request = vi.fn(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'PROP-1' }) }))
    const { store, calls } = fixture({ createProposal: request as unknown as WorkbenchRemote['createProposal'] })
    await store.loadWorkspace(); await store.loadAssets()
    expect(calls.assets).toBe(1)
    expect(await store.createProposal({ title: '拆分结算模块', description: '订单与结算耦合过深' })).toBe(true)
    expect(request).toHaveBeenCalledWith({ projectId: 'a', title: '拆分结算模块', description: '订单与结算耦合过深' })
    expect(store.getSnapshot().notice).toContain('方案已登记为草稿')
    await store.loadAssets()
    expect(calls.assets).toBeGreaterThan(1)
    expect(store.getSnapshot().assets?.projectId).toBe('a')
  })
  it('updates proposal status with backfilled requirement ids', async () => {
    const request = vi.fn(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'PROP-1', status: 'accepted' }) }))
    const { store } = fixture({ updateProposal: request as unknown as WorkbenchRemote['updateProposal'], assets: id => ok(assets(id)) })
    await store.loadWorkspace()
    expect(await store.updateProposalStatus('PROP-1', 'accepted', ['R-1'])).toBe(true)
    expect(request).toHaveBeenCalledWith({ projectId: 'a', proposalId: 'PROP-1', status: 'accepted', linkedRequirementIds: ['R-1'] })
  })
  it('revises a proposal body then drops the cached asset snapshot', async () => {
    const request = vi.fn(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'PROP-1' }) }))
    const { store, calls } = fixture({ reviseProposal: request as unknown as WorkbenchRemote['reviseProposal'] })
    await store.loadWorkspace(); await store.loadAssets()
    expect(calls.assets).toBe(1)
    expect(await store.reviseProposal('PROP-1', { plan: '补齐结算拆分步骤', summary: '补齐步骤' })).toBe(true)
    // 只提交实际变化的字段；项目与方案 id 由 store 补齐，页面不重复传。
    expect(request).toHaveBeenCalledWith({ projectId: 'a', proposalId: 'PROP-1', plan: '补齐结算拆分步骤', summary: '补齐步骤' })
    expect(store.getSnapshot().notice).toContain('方案正文已修订')
    await store.loadAssets()
    expect(calls.assets).toBeGreaterThan(1)
  })
  it('creates a defect then drops the cached asset snapshot', async () => {
    const request = vi.fn(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'DFT-1' }) }))
    const { store, calls } = fixture({ createDefect: request as unknown as WorkbenchRemote['createDefect'] })
    await store.loadWorkspace(); await store.loadAssets()
    expect(calls.assets).toBe(1)
    expect(await store.createDefect({ title: '登录失败无提示', severity: 'high', expected: '显示错误提示', actual: '显示内部堆栈' })).toBe(true)
    expect(request).toHaveBeenCalledWith({ projectId: 'a', title: '登录失败无提示', severity: 'high', expected: '显示错误提示', actual: '显示内部堆栈' })
    expect(store.getSnapshot().notice).toContain('缺陷已登记')
    await store.loadAssets()
    expect(calls.assets).toBeGreaterThan(1)
  })
  it('advances defect status and only sends regression ids when supplied', async () => {
    const request = vi.fn(() => ok({ ok: true, rowJson: JSON.stringify({ id: 'BUG-1', status: 'verified' }) }))
    const { store } = fixture({ updateDefect: request as unknown as WorkbenchRemote['updateDefect'], assets: id => ok(assets(id)) })
    await store.loadWorkspace()
    expect(await store.updateDefectStatus('BUG-1', 'verified')).toBe(true)
    expect(request).toHaveBeenLastCalledWith({ projectId: 'a', defectId: 'BUG-1', status: 'verified' })
    expect(await store.updateDefectStatus('BUG-1', 'closed', ['FUNC-1'])).toBe(true)
    expect(request).toHaveBeenLastCalledWith({ projectId: 'a', defectId: 'BUG-1', status: 'closed', regressionCaseIds: ['FUNC-1'] })
  })
  it('loads project context without collecting pytest or scanning history', async () => {
    const { store, calls } = fixture()
    await store.loadWorkspace()
    expect(store.getSnapshot().project?.project.id).toBe('a')
    // 驾驶舱是独立的工作区级视图，项目上下文加载不应顺带读取它。
    expect(calls).toEqual({ project: 1, assets: 0, collect: 0, history: 0, cockpit: 0 })
  })
  it('shares static assets and in-flight reads across independent module mounts', async () => {
    const pending = deferred<{ ok: true; value: AssetView }>()
    const request = vi.fn(() => pending.promise)
    const { store } = fixture({ assets: request })
    await store.loadWorkspace()
    const left = store.loadAssets(); const right = store.loadAssets()
    pending.resolve({ ok: true, value: assets('a') }); await Promise.all([left, right]); await store.loadAssets()
    expect(request).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().assets?.projectId).toBe('a')
  })
  it('skips subscribers when a quiet poll returns the same asset revision', async () => {
    const snapshot = { ...assets('a'), revision: 'revision-1' }
    const request = vi.fn(() => ok(snapshot))
    const { store } = fixture({ assets: request })
    await store.loadWorkspace(); await store.loadAssets()
    let notifications = 0
    const unsubscribe = store.subscribe(() => { notifications += 1 })
    await store.loadAssets(true, true)
    expect(request).toHaveBeenCalledTimes(2)
    expect(notifications).toBe(0)
    unsubscribe()
  })
  it('notifies when a quiet poll returns a changed asset revision', async () => {
    let revision = 1
    const { store } = fixture({ assets: () => ok({ ...assets('a'), revision: `revision-${revision}` }) })
    await store.loadWorkspace(); await store.loadAssets()
    let notifications = 0
    const unsubscribe = store.subscribe(() => { notifications += 1 })
    revision = 2
    await store.loadAssets(true, true)
    expect(store.getSnapshot().assets?.revision).toBe('revision-2')
    expect(notifications).toBe(1)
    unsubscribe()
  })
  it('collapses overlapping quiet polls instead of stacking every interval', async () => {
    const pending = deferred<{ ok: true; value: AssetView }>()
    const request = vi.fn(() => pending.promise)
    const { store } = fixture({ assets: request })
    await store.loadWorkspace()
    const first = store.loadAssets(true, true)
    const second = store.loadAssets(true, true)
    expect(request).toHaveBeenCalledOnce()
    pending.resolve({ ok: true, value: { ...assets('a'), revision: 'revision-1' } })
    await Promise.all([first, second])
  })
  it('keeps the newest snapshot when an older same-project poll resolves later', async () => {
    const older = deferred<{ ok: true; value: AssetView }>()
    const newer = deferred<{ ok: true; value: AssetView }>()
    const requests = [older, newer]
    let call = 0
    const { store } = fixture({ assets: () => requests[call++]!.promise })
    await store.loadWorkspace()

    const quietPoll = store.loadAssets(true, true)
    const forcedRefresh = store.loadAssets(true)
    newer.resolve({ ok: true, value: { ...assets('a'), revision: 'revision-new' } })
    await forcedRefresh
    older.resolve({ ok: true, value: { ...assets('a'), revision: 'revision-old' } })
    await quietPoll

    expect(store.getSnapshot().assets?.revision).toBe('revision-new')
    // 缓存也必须保留新快照：下一次（非强制）读取不能再拿到旧版本。
    const callsBefore = call
    await store.loadAssets()
    expect(call).toBe(callsBefore)
    expect(store.getSnapshot().assets?.revision).toBe('revision-new')
  })

  it('ignores a failed older poll instead of clearing the newest snapshot', async () => {
    const older = deferred<{ ok: true; value: AssetView }>()
    const newer = deferred<{ ok: true; value: AssetView }>()
    const requests = [older, newer]
    let call = 0
    const { store } = fixture({ assets: () => requests[call++]!.promise })
    await store.loadWorkspace()

    const quietPoll = store.loadAssets(true, true)
    const forcedRefresh = store.loadAssets(true)
    newer.resolve({ ok: true, value: { ...assets('a'), revision: 'revision-new' } })
    await forcedRefresh
    older.reject(new Error('stale request failed'))
    await quietPoll

    expect(store.getSnapshot().assets?.revision).toBe('revision-new')
    expect(store.getSnapshot().error).toBe('')
  })

  it('does not let an old project response replace the newly selected context', async () => {
    const pending = deferred<{ ok: true; value: AssetView }>()
    const { store } = fixture({ assets: id => id === 'a' ? pending.promise : ok(assets(id)) })
    await store.loadWorkspace(); const old = store.loadAssets()
    await store.selectProject('b'); await store.loadAssets()
    pending.resolve({ ok: true, value: assets('a') }); await old
    expect(store.getSnapshot().filters.projectId).toBe('b')
    expect(store.getSnapshot().assets?.projectId).toBe('b')
  })
  it('preserves collection across module mounts and separates edited filters from collected scope', async () => {
    const collection: CollectionView = { items: [{ nodeid: 'test.py::test_login[second]', caseId: 'login', title: '', module: '', file: '', suite: 'api', priority: 'P0', skipped: false, skipReason: '', digest: '' }], errors: [] }
    const { store, calls } = fixture({ collect: () => { calls.collect++; return ok(collection) } })
    await store.loadWorkspace(); await store.collect(); store.selectNode(collection.items[0].nodeid, true)
    await store.loadAssets(); await store.loadAssets()
    await store.collect()
    expect(store.request().nodeids).toEqual(['test.py::test_login[second]'])
    expect(calls.collect).toBe(1)
    expect(store.getSnapshot().collection?.localCacheHit).toBe(true)
    store.updateFilters({ keyword: 'different' })
    expect(store.getSnapshot().collection?.value.items).toHaveLength(1)
    expect(store.collectionCurrent()).toBe(false)
    expect(() => store.request()).toThrow('范围已变化')
  })
  it('reuses one history page and only loads the requested page', async () => {
    const { store, calls } = fixture(); await store.loadWorkspace()
    await Promise.all([store.loadHistory(0), store.loadHistory(0)]); await store.loadHistory(0)
    expect(calls.history).toBe(1)
    await store.loadHistory(20)
    expect(calls.history).toBe(2)
    expect(store.getSnapshot().history?.offset).toBe(20)
  })
  it('keeps report options out of the pytest collection cache identity', () => {
    const context = { projectId: 'a', env: 'test', suite: 'api', level: 'P0', keyword: '' }
    expect(collectionKey(context)).toBe(collectionKey({ ...context, keyword: '  ' }))
    expect(collectionKey(context)).not.toBe(collectionKey({ ...context, env: 'stage' }))
  })
  it('keeps the latest page when earlier history verification finishes later', async () => {
    const pending = deferred<{ ok: true; value: { items: []; offset: number; limit: number; total: number } }>()
    const { store } = fixture({ historyPage: request => request.offset === 0 ? pending.promise : ok({ items: [], offset: request.offset, limit: 20, total: 60 }) })
    await store.loadWorkspace(); const earlier = store.loadHistory(0); await store.loadHistory(20)
    pending.resolve({ ok: true, value: { items: [], offset: 0, limit: 20, total: 60 } }); await earlier
    expect(store.getSnapshot().history?.offset).toBe(20)
  })
  it('preserves a verified history page and exposes only its scoped refresh error', async () => {
    let fail = false
    const { store } = fixture({ historyPage: ({ offset }) => {
      if (fail) throw new Error('history temporarily unavailable')
      return ok({ items: [], offset, limit: 20, total: 40 })
    } })
    await store.loadWorkspace()
    await store.loadHistory(20)
    fail = true
    await store.loadHistory(0, true)
    expect(store.getSnapshot().history?.offset).toBe(20)
    expect(store.getSnapshot().historyError).toBe('history temporarily unavailable')
    fail = false
    await store.loadHistory(0, true)
    expect(store.getSnapshot().historyError).toBeUndefined()
  })

  it('rejects a preview that resolves after the request filters were edited', async () => {
    const pending = deferred<{ ok: true; value: { executable: string; argv: string[]; cwd: string; display: string } }>()
    const { store } = fixture({ preview: () => pending.promise })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all'); const earlier = store.preview()
    store.updateFilters({ keyword: 'changed' }); pending.resolve({ ok: true, value: { executable: 'python', argv: [], cwd: '', display: 'old command' } }); await earlier
    expect(store.getSnapshot().preview).toBeUndefined()
  })
  it('merges fresh target-archive corruption into a previously passing history row', async () => {
    const run = { runId: 'run-1', projectId: 'a', env: 'test', suite: 'api', outputDir: 'out', state: 'completed', archiveComplete: true, effectivePass: true, errors: [] }
    const { store } = fixture({ historyPage: () => ok({ items: [run], offset: 0, limit: 20, total: 1 }), artifact: () => ok({ name: 'result.json', content: '{broken', contentType: 'application/json', run: { ...run, archiveComplete: false, effectivePass: false, errors: ['Result JSON invalid'] } }) })
    await store.loadWorkspace(); await store.loadHistory(); await store.openArtifact('run-1')
    expect(store.getSnapshot().history?.items[0]).toMatchObject({ archiveComplete: false, effectivePass: false, errors: ['Result JSON invalid'] })
    expect(store.getSnapshot().artifact?.data?.content).toBe('{broken')
  })
  it.each(['success', 'error'])('keeps the refreshed workspace when an earlier workspace read finishes with %s', async outcome => {
    const pending = deferred<{ ok: true; value: WorkspaceView }>(); let reads = 0
    const current = { ...workspace, workspaceRoot: 'D:/new workspace' }
    const { store } = fixture({ workspace: () => ++reads === 1 ? pending.promise : ok(current) })
    const earlier = store.loadWorkspace(); await store.refresh()
    if (outcome === 'success') pending.resolve({ ok: true, value: workspace }); else pending.reject(new Error('stale workspace failure'))
    await earlier
    expect(store.getSnapshot().workspace?.workspaceRoot).toBe(current.workspaceRoot)
    expect(store.getSnapshot().error).toBe('')
  })
  it('isolates pending assets and collections when the configured workspace changes with the same project ID', async () => {
    const pendingAssets = deferred<{ ok: true; value: AssetView }>(); const pendingCollection = deferred<{ ok: true; value: CollectionView }>()
    let workspaceReads = 0; let assetReads = 0; let collectionReads = 0
    const current = { ...workspace, workspaceRoot: 'D:/new workspace' }
    const { store } = fixture({ workspace: () => ok(++workspaceReads === 1 ? workspace : current), assets: id => ++assetReads === 1 ? pendingAssets.promise : ok({ ...assets(id), generatedAt: 'new' }), collect: () => ++collectionReads === 1 ? pendingCollection.promise : ok({ items: [], errors: [], collectedAt: 'new' }) })
    await store.loadWorkspace(); const oldAssets = store.loadAssets(); const oldCollection = store.collect()
    await store.refresh(); await store.collect()
    pendingAssets.resolve({ ok: true, value: { ...assets('a'), generatedAt: 'old' } }); pendingCollection.resolve({ ok: true, value: { items: [], errors: [], collectedAt: 'old' } }); await Promise.all([oldAssets, oldCollection])
    await store.loadAssets(); await store.collect()
    expect(store.getSnapshot().assets?.generatedAt).toBe('new')
    expect(store.getSnapshot().collection?.value.collectedAt).toBe('new')
  })
  it('does not republish an unchanged idle task on every poll', async () => {
    vi.useFakeTimers()
    const task = passingTask()
    const { store } = fixture({ task: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }) })
    const disconnect = store.connect()
    try {
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(2000)
      expect(store.getSnapshot().task?.taskId).toBe(task.taskId)
      const before = store.getSnapshot()
      let revisions = 0
      const unsubscribe = store.subscribe(() => { revisions++ })
      await vi.advanceTimersByTimeAsync(8000)
      await vi.advanceTimersByTimeAsync(0)
      expect(revisions).toBe(0)
      expect(store.getSnapshot()).toBe(before)
      unsubscribe()
    } finally { disconnect(); vi.useRealTimers() }
  })
  it('keeps a task from another workspace out of the same-named local project', async () => {
    const elsewhere: TaskView = { taskId: 'task-elsewhere', runId: 'run-elsewhere', projectId: 'a', workspaceRoot: 'D:/other workspace', env: 'test', suite: 'all', status: 'running', createdAt: '', finishedAt: '', outputDir: '', archiveComplete: false, effectivePass: false, message: '', exitCode: null, command: { executable: 'python', argv: [], cwd: '', display: '' } }
    const { store } = fixture({ task: () => ok(elsewhere) }); const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().hostTask?.taskId).toBe(elsewhere.taskId))
      await store.selectProject('a')
      expect(store.getSnapshot().task).toBeUndefined()
      expect(store.getSnapshot().hostTask?.workspaceRoot).toBe(elsewhere.workspaceRoot)
    } finally { disconnect() }
  })
  it('does not apply an earlier exact-case action to the newly selected project', async () => {
    const pending = deferred<{ ok: true; value: CollectionView }>()
    const item = (file: string) => ({ nodeid: `${file}::test_login`, caseId: 'shared-case', title: '', module: '', file, suite: 'api', priority: 'P0', skipped: false, skipReason: '', digest: '' })
    const { store } = fixture({ collect: request => request.projectId === 'a' ? pending.promise : ok({ items: [item('b.py')], errors: [] }) })
    await store.loadWorkspace(); await store.selectProject('b'); await store.collect(); await store.selectProject('a')
    const preparing = store.selectCaseIds(['shared-case']); await store.selectProject('b')
    pending.resolve({ ok: true, value: { items: [item('a.py')], errors: [] } })
    expect(await preparing).toBe(false)
    expect(store.getSnapshot().selected).toEqual([])
    expect(store.getSnapshot().filters.projectId).toBe('b')
  })
  it('keeps the source plan only for the exact selection it belongs to', async () => {
    const item = (nodeid: string) => ({ nodeid, caseId: 'shared-case', title: '', module: '', file: '', suite: 'api', priority: 'P0', skipped: false, skipReason: '', digest: '' })
    const { store } = fixture({ collect: () => ok({ items: [item('api/test_shared.py::test_shared')], errors: [] }) })
    await store.loadWorkspace(); await store.selectProject('a')
    expect(await store.selectCaseIds(['shared-case'], { id: 'PLAN-1', name: 'v1 回归' })).toBe(true)
    expect(store.request().planId).toBe('PLAN-1')
    store.setSelection('all')
    expect(store.request().planId).toBeUndefined()
    expect(await store.selectCaseIds(['shared-case'])).toBe(true)
    expect(store.request().planId).toBeUndefined()
  })
  it('preserves fresh failed archive inspection when a stored terminal task snapshot arrives', async () => {
    const task: TaskView = { taskId: 'task-complete', runId: 'run-complete', projectId: 'a', workspaceRoot: workspace.workspaceRoot, env: 'test', suite: 'all', status: 'completed', createdAt: '', finishedAt: '', outputDir: 'out', archiveComplete: true, effectivePass: true, message: '', exitCode: 0, command: { executable: 'python', argv: [], cwd: '', display: '' } }
    const run = { runId: task.runId, projectId: task.projectId, env: task.env, suite: task.suite, outputDir: task.outputDir, state: task.status, archiveComplete: false, effectivePass: false, errors: ['Result JSON damaged'] }
    const { store } = fixture({ task: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), stop: () => ok(task), artifact: () => ok({ name: 'result.json', content: '{broken', contentType: 'application/json', run }) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId); await store.stop(task.taskId)
      expect(store.getSnapshot().task).toMatchObject({ archiveComplete: false, effectivePass: false })
    } finally { disconnect() }
  })
  it('restores a valid environment after leaving a project before its first context read finishes', async () => {
    const pending = deferred<{ ok: true; value: ProjectView }>(); let aReads = 0
    const { store } = fixture({ project: id => id === 'a' && ++aReads === 1 ? pending.promise : ok(project(id)) })
    const first = store.loadWorkspace(); await vi.waitFor(() => expect(aReads).toBe(1))
    await store.selectProject('b'); pending.resolve({ ok: true, value: project('a') }); await first; await store.selectProject('a')
    expect(store.getSnapshot().filters.env).toBe('test')
  })
  it.each(['result.json', 'env-check.json', 'run-manifest.json'])('withdraws verified pass after %s cannot be read and keeps it withdrawn after a stale task snapshot', async name => {
    const task = passingTask()
    const { store } = fixture({ task: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), stop: () => ok(task), artifact: () => Promise.reject(new Error('read unavailable')) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId, name); await store.stop(task.taskId)
      expect(store.getSnapshot().task).toMatchObject({ status: 'completed', archiveComplete: false, effectivePass: false })
      expect(store.getSnapshot().artifact?.error).toContain('当前基础证据无法核验：read unavailable')
    } finally { disconnect() }
  })
  it.each(['report.html', 'test-report.md', 'errors.log'])('keeps verified base evidence when the auxiliary %s cannot be read', async name => {
    const task = passingTask()
    const { store } = fixture({ task: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), artifact: () => Promise.reject(new Error('auxiliary missing')) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId, name)
      expect(store.getSnapshot().task).toMatchObject({ archiveComplete: true, effectivePass: true })
      expect(store.getSnapshot().artifact?.error).toBe('auxiliary missing')
    } finally { disconnect() }
  })
  it('does not withdraw a new workspace run because an old same-ID workspace evidence read failed late', async () => {
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['artifact']>>>()
    let currentWorkspace = workspace; let task = passingTask()
    const { store } = fixture({ workspace: () => ok(currentWorkspace), task: () => ok(task), stop: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), artifact: () => pending.promise })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      const earlier = store.openArtifact(task.runId)
      currentWorkspace = { ...workspace, workspaceRoot: 'D:/new workspace' }; task = { ...task, workspaceRoot: currentWorkspace.workspaceRoot }
      await store.refresh(); await store.stop(task.taskId)
      pending.reject(new Error('old workspace unavailable')); await earlier
      expect(store.getSnapshot().task).toMatchObject({ workspaceRoot: currentWorkspace.workspaceRoot, archiveComplete: true, effectivePass: true })
      expect(store.getSnapshot().artifact).toBeUndefined()
    } finally { disconnect() }
  })
  it.each(['cancelled', 'interrupted', 'orphaned'])('keeps a %s task non-passing even when its independently inspected archive passes', async status => {
    const task = { ...passingTask(), status, effectivePass: false }
    const run = { runId: task.runId, projectId: task.projectId, env: task.env, suite: task.suite, outputDir: task.outputDir, state: 'completed', archiveComplete: true, effectivePass: true, errors: [] }
    const { store } = fixture({ task: () => ok(task), stop: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), artifact: () => ok({ name: 'result.json', content: '{}', contentType: 'application/json', run }) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId)
      expect(store.getSnapshot().task).toMatchObject({ status, effectivePass: false })
      await store.stop(task.taskId)
      expect(store.getSnapshot().task).toMatchObject({ status, effectivePass: false })
      expect(store.getSnapshot().artifact?.data?.run?.effectivePass).toBe(true)
    } finally { disconnect() }
  })
  it('keeps inspections scoped to the project when two external archives share one run ID', async () => {
    let task = passingTask()
    const { store } = fixture({ task: () => ok(task), stop: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), artifact: () => Promise.reject(new Error('unavailable in project a')) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId)
      await store.selectProject('b'); task = { ...task, taskId: 'task-b', projectId: 'b' }; await store.stop(task.taskId)
      expect(store.getSnapshot().task).toMatchObject({ projectId: 'b', archiveComplete: true, effectivePass: true })
    } finally { disconnect() }
  })
  it.each([{ status: 'failed', exitCode: 2 }, { status: 'failed', exitCode: 0 }, { status: 'completed', exitCode: 2 }, { status: 'completed', exitCode: null }])('keeps Host task $status / exit $exitCode non-passing when the independent archive passes', async outcome => {
    const task = { ...passingTask(), ...outcome, effectivePass: false }
    const run = { runId: task.runId, projectId: task.projectId, env: task.env, suite: task.suite, outputDir: task.outputDir, state: 'completed', archiveComplete: true, effectivePass: true, errors: [] }
    const { store } = fixture({ task: () => ok(task), stop: () => ok(task), logs: () => ok({ text: '', nextCursor: 0, done: true }), artifact: () => ok({ name: 'result.json', content: '{}', contentType: 'application/json', run }) })
    const disconnect = store.connect()
    try {
      await vi.waitFor(() => expect(store.getSnapshot().task?.taskId).toBe(task.taskId))
      await store.openArtifact(task.runId); await store.stop(task.taskId)
      expect(store.getSnapshot().task).toMatchObject({ ...outcome, effectivePass: false })
      expect(store.getSnapshot().artifact?.data?.run?.effectivePass).toBe(true)
    } finally { disconnect() }
  })
})
describe('workspace manifest bootstrap on settings save', () => {
  const missing = (): WorkspaceView => ({ configured: false, workspaceRoot: 'C:/new workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', projects: [], message: '所选目录缺少工作区清单', revision: 'r0' })
  const ready = (): WorkspaceView => ({ ...missing(), configured: true, message: '', revision: 'r1' })
  it('creates the manifest when a saved directory has none', async () => {
    let current = missing()
    let initialized = 0
    const { store } = fixture({
      workspace: () => ok(current),
      initializeWorkspace: () => { initialized++; current = ready(); return ok(current) },
    })
    await store.ensureWorkspaceManifest()
    expect(initialized).toBe(1)
    expect(store.getSnapshot().workspace).toMatchObject({ configured: true, workspaceRoot: 'C:/new workspace' })
  })
  it('does not create a manifest without a selected directory', async () => {
    let initialized = 0
    const { store } = fixture({
      workspace: () => ok({ ...missing(), workspaceRoot: '' }),
      initializeWorkspace: () => { initialized++; return ok(ready()) },
    })
    await store.ensureWorkspaceManifest()
    expect(initialized).toBe(0)
  })
  it('keeps an already configured workspace untouched', async () => {
    let initialized = 0
    const { store } = fixture({ initializeWorkspace: () => { initialized++; return ok(workspace) } })
    await store.ensureWorkspaceManifest()
    expect(initialized).toBe(0)
    expect(store.getSnapshot().workspace?.configured).toBe(true)
  })
  it('blocks start without creating a run when required environment health fails', async () => {
    let started = 0
    const health: EnvironmentHealth = { projectId: 'a', env: 'test', envRevision: 'rev-1', checkedAt: '2026-11-26T10:00:00+08:00', durationMs: 10, stale: false, passed: false, checks: [{ id: 'api', name: '用户服务', type: 'http', required: true, status: 'fail', category: 'unreachable', detail: 'refused', durationMs: 1 }] }
    const { store } = fixture({ start: () => { started++; return ok(passingTask()) }, environmentHealth: () => ok(health) })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all')
    await store.start()
    expect(started).toBe(0)
    expect(store.getSnapshot().task).toBeUndefined()
    expect(store.getSnapshot().environmentBlock?.checks[0]?.id).toBe('api')
    expect(store.getSnapshot().environmentHealth?.passed).toBe(false)
  })
  it('starts normally when environment health passes', async () => {
    let started = 0
    const health: EnvironmentHealth = { projectId: 'a', env: 'test', envRevision: 'rev-1', checkedAt: '2026-11-26T10:00:00+08:00', durationMs: 10, stale: false, passed: true, checks: [{ id: 'api', name: '用户服务', type: 'http', required: true, status: 'pass', category: '', detail: 'ok', durationMs: 1 }] }
    const { store } = fixture({ start: () => { started++; return ok(passingTask()) }, environmentHealth: () => ok(health) })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all')
    await store.start()
    expect(started).toBe(1)
    expect(store.getSnapshot().environmentBlock).toBeUndefined()
  })
  it('does not silently start a changed execution scope after asynchronous health preflight', async () => {
    let started = 0
    const health: EnvironmentHealth = { projectId: 'a', env: 'test', envRevision: 'rev-1', checkedAt: '2026-12-25T15:18:40Z', durationMs: 10, stale: false, passed: true, checks: [] }
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['environmentHealth']>>>()
    const { store } = fixture({ start: () => { started++; return ok(passingTask()) }, environmentHealth: () => pending.promise })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all')
    const run = store.start()
    expect(store.getSnapshot().loading).toContain('environment-health')
    store.updateFilters({ report: 'html' })
    pending.resolve(await ok(health))
    await run
    expect(started).toBe(0)
    expect(store.getSnapshot().notice).toContain('执行参数已变化')
    expect(store.getSnapshot().loading).not.toContain('environment-health')
  })
  it('cancels a pending start if the collected execution items are refreshed meanwhile', async () => {
    let started = 0
    const health: EnvironmentHealth = { projectId: 'a', env: 'test', envRevision: 'rev-1', checkedAt: '2026-12-25T15:18:40Z', durationMs: 10, stale: false, passed: true, checks: [] }
    const pending = deferred<Awaited<ReturnType<WorkbenchRemote['environmentHealth']>>>()
    const { store } = fixture({ start: () => { started++; return ok(passingTask()) }, environmentHealth: () => pending.promise })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all')
    const run = store.start()
    await store.collect(true)
    pending.resolve(await ok(health))
    await run
    expect(started).toBe(0)
    expect(store.getSnapshot().notice).toContain('执行参数已变化')
  })
  it('passes a manual override straight to the host when the engineer chooses it', async () => {
    let request: Record<string, unknown> | undefined
    const { store } = fixture({ start: (body: Record<string, unknown>) => { request = body; return ok(passingTask()) } })
    await store.loadWorkspace(); await store.collect(); store.setSelection('all')
    await store.start({ reason: '人工排查后放行', envRevision: 'rev-1', at: '2026-11-26T10:00:00+08:00' })
    expect((request?.environmentOverride as { reason?: string } | undefined)?.reason).toBe('人工排查后放行')
  })
})


describe('project Git read model', () => {
  const gitView = (branch: string) => ({ topology: 'single' as const, root: initGit({ isRepository: true, dirty: false, branch }), code: initGit(), workspace: initGit() })
  it('clears the old topology on project switch and ignores an older project response', async () => {
    const stale = deferred<{ ok: true; value: ReturnType<typeof gitView> }>()
    const next = deferred<{ ok: true; value: ReturnType<typeof gitView> }>()
    const { store } = fixture({ projectGitStatus: (id) => id === 'a' ? stale.promise : next.promise })
    await store.loadWorkspace(); await store.selectProject('a')
    const old = store.loadProjectGit()
    await store.selectProject('b')
    expect(store.getSnapshot().projectGit).toBeUndefined()
    const fresh = store.loadProjectGit()
    next.resolve({ ok: true, value: gitView('b-main') }); await fresh
    stale.resolve({ ok: true, value: gitView('a-dev') }); await old
    expect(store.getSnapshot().projectGit?.root.branch).toBe('b-main')
  })
  it('keeps the newest same-project refresh and exposes a retryable local error', async () => {
    const older = deferred<{ ok: true; value: ReturnType<typeof gitView> }>()
    const newer = deferred<{ ok: true; value: ReturnType<typeof gitView> }>()
    const projectGitStatus = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise).mockRejectedValueOnce(new Error('git status unavailable'))
    const { store } = fixture({ projectGitStatus })
    await store.loadWorkspace(); await store.selectProject('a')
    const old = store.loadProjectGit(); const fresh = store.loadProjectGit()
    newer.resolve({ ok: true, value: gitView('new-main') }); await fresh
    older.resolve({ ok: true, value: gitView('old-dev') }); await old
    expect(store.getSnapshot().projectGit?.root.branch).toBe('new-main')
    await store.loadProjectGit()
    expect(store.getSnapshot().projectGit).toBeUndefined()
    expect(store.getSnapshot().projectGitError).toContain('git status unavailable')
    expect(store.getSnapshot().loading).not.toContain('project-git')
  })
  it('does not retain the last repository when switching without refreshing', async () => {
    const { store } = fixture({ projectGitStatus: () => ok(gitView('a-main')) })
    await store.loadWorkspace(); await store.selectProject('a'); await store.loadProjectGit()
    expect(store.getSnapshot().projectGit?.root.branch).toBe('a-main')
    await store.selectProject('b')
    expect(store.getSnapshot().projectGit).toBeUndefined()
  })
})

it('reopening cached pages does not broadcast transient loading updates', async () => {
  const { store, calls } = fixture()
  await store.loadWorkspace()
  await store.selectProject('a')
  const read = () => Promise.all([store.loadAssets(),store.loadAutomation(),store.loadImpact(),
    store.loadHistory(),store.loadTasks(false),store.loadReleases(),store.loadDocuments(),store.loadProductDocsBaseline()])
  await read()
  expect(store.getSnapshot().error).toBe('')
  const before = {...calls}
  const changed = vi.fn()
  const unsubscribe = store.subscribe(changed)
  await read()
  expect(calls).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  await store.loadAssets(true)
  expect(calls.assets).toBe(before.assets+1)
  expect(changed).toHaveBeenCalled()
  unsubscribe()
})

it('keeps page filter identity stable across unrelated updates and repeated choices', () => {
  const {store} = fixture()
  const empty = store.viewFilter('requirements')
  store.notify('updated')
  expect(store.viewFilter('requirements')).toBe(empty)
  store.setViewFilter('requirements',{query:'abc'})
  const snapshot = store.getSnapshot()
  store.setViewFilter('requirements',{query:'abc'})
  expect(store.getSnapshot()).toBe(snapshot)
  store.setViewFilter('requirements',{lifecycle:'draft'})
  expect(store.getSnapshot()).not.toBe(snapshot)
})
