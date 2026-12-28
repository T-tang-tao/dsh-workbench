import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertPathWithin, ExecutionIsolationManager, safeIsolationSegment, worktreeGitArgs } from '../../src/superagent/host/isolation.ts'
import type { IsolationRecord } from '../../src/superagent/host/schema.ts'
import type { Store } from '../../src/superagent/host/store.ts'

function fakeStore(): Store {
  const records = new Map<string, IsolationRecord>()
  return {
    isolation: (id: string) => records.get(id),
    isolations: () => [...records.values()],
    putIsolation: async (record: IsolationRecord) => { records.set(record.isolationId, record) },
    updateIsolation: async (id: string, update: (current: IsolationRecord) => IsolationRecord) => {
      const current = records.get(id)
      if (!current) throw new Error(`missing ${id}`)
      const next = update(current)
      records.set(id, next)
      return next
    },
  } as unknown as Store
}

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dsh-isolation-test-'))
}

describe('execution isolation', () => {
  it('preserves the full logical isolation ID but uses a compact physical lease and keeps it through reconcile', async () => {
    const root=await tempDir(), project=join(root,'project'), isolationRoot=join(root,'deep','isolated','temporary','profile')
    try {
      await mkdir(project)
      const store=fakeStore(), manager=new ExecutionIsolationManager(store,{root:isolationRoot})
      const ticket='SA-20261224-001', assignment='asg-'+ticket+'-9876543210', session='sa-worker-'+ticket+'-9-12345678-1234-1234-1234-123456789abc'
      const lease=await manager.acquire({ticketId:ticket,assignmentId:assignment,sessionId:session,projectRoot:project,intent:'read'})
      expect(lease.isolationId).toBe(`iso-${ticket}-${assignment}-${session}`)
      const physical=dirname(lease.dataRoot)
      expect(basename(physical)).toMatch(/^l-[a-f0-9]{24}$/)
      expect(lease.reportRoot).toBe(join(physical,'reports'))
      await manager.reconcile(new Set([session]))
      await expect(access(join(physical,'lease.json'))).resolves.toBeUndefined()
      await manager.release(lease.isolationId,'test')
      expect(store.isolation(lease.isolationId)?.status).toBe('released')
      await expect(access(physical)).rejects.toThrow()
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('creates and removes a real Git worktree for long native assignment identifiers without losing the seed commit', async () => {
    const root=await tempDir(), project=join(root,'fixture-repository'), isolationRoot=join(root,'native-desktop-profile','more-temporary-directory')
    const git=(cwd:string,...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    try {
      await mkdir(project);git(project,'init','-b','main');git(project,'config','user.name','Fixture');git(project,'config','user.email','fixture@example.test');await writeFile(join(project,'todo.py'),'fixture');git(project,'add','.');git(project,'commit','-m','seed')
      const store=fakeStore(),manager=new ExecutionIsolationManager(store,{root:isolationRoot})
      const ticket='SA-20261224-001',assignment='asg-'+ticket+'-2',session='sa-worker-'+ticket+'-3-12345678-1234-1234-1234-123456789abc'
      const lease=await manager.acquire({ticketId:ticket,assignmentId:assignment,sessionId:session,projectRoot:project,intent:'write'})
      expect(lease.mode).toBe('worktree');expect(basename(dirname(lease.executionRoot))).toMatch(/^l-[a-f0-9]{24}$/);expect(git(lease.executionRoot,'rev-parse','HEAD')).toBe(git(project,'rev-parse','HEAD'))
      await store.updateIsolation(lease.isolationId,row=>({...row,stop:{state:'stop-confirmed',requestedAt:'x',confirmedAt:'y',reason:'fixture',requestedBy:'recovery'}}))
      await manager.release(lease.isolationId,'test');expect(store.isolation(lease.isolationId)?.status).toBe('released');expect(git(project,'worktree','list','--porcelain')).not.toContain(lease.executionRoot.replaceAll('\\','/'))
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('explains an unborn Git repository before allocating a write lease and permits retry after the first commit', async () => {
    const root = await tempDir(), project = join(root, 'repo'), isolationRoot = join(root, 'isolations')
    const git = (...args: string[]) => execFileSync('git', args, {cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
    try {
      await mkdir(project)
      git('init', '-b', 'main')
      await writeFile(join(project, 'README.md'), 'new project skeleton')
      const store = fakeStore(), manager = new ExecutionIsolationManager(store, {root: isolationRoot})
      const request = {ticketId: 'T-unborn', assignmentId: 'A-unborn', sessionId: 'S-unborn', projectRoot: project, intent: 'write' as const}
      await expect(manager.acquire(request)).rejects.toThrow(/尚无首次提交.*本地.*重试/)
      expect(store.isolations()).toHaveLength(0)
      await expect(access(isolationRoot)).rejects.toThrow()
      expect(git('status', '--porcelain')).toBe('?? README.md')
      expect(await readFile(join(project, 'README.md'), 'utf8')).toBe('new project skeleton')
      git('config', 'user.name', 'Fixture')
      git('config', 'user.email', 'fixture@example.test')
      git('add', 'README.md'); git('commit', '-m', 'initial scaffold')
      const retry = await manager.acquire({...request, sessionId: 'S-retry'})
      expect(retry.mode).toBe('worktree')
      expect(retry.executionRoot).not.toBe(project)
      await store.updateIsolation(retry.isolationId, row => ({...row, stop: {state: 'stop-confirmed', requestedAt: 'x', confirmedAt: 'y', reason: 'fixture', requestedBy: 'recovery'}}))
      await manager.release(retry.isolationId, 'fixture')
      expect(store.isolation(retry.isolationId)?.status).toBe('released')
      expect(git('status', '--porcelain')).toBe('')
    } finally { await rm(root, {recursive: true, force: true}) }
  })

  it('releases a legacy full-ID lease without treating a different compact directory as its cleanup target', async () => {
    const root=await tempDir(), project=join(root,'project'), isolationRoot=join(root,'isolations'), id='iso-old-ticket-old-assignment-old-session';
    try {
      await mkdir(project);const bucket=createHash('sha256').update(resolve(project).toLowerCase()).digest('hex').slice(0,16),parent=join(isolationRoot,bucket,'leases'),legacy=join(parent,id),compact=join(parent,'l-'+createHash('sha256').update(id).digest('hex').slice(0,24));
      await mkdir(join(legacy,'test-data'),{recursive:true});await mkdir(join(legacy,'reports'));await mkdir(compact);await writeFile(join(compact,'retain.txt'),'must not touch');
      const store=fakeStore(),manager=new ExecutionIsolationManager(store,{root:isolationRoot});await store.putIsolation({isolationId:id,ticketId:'old-ticket',assignmentId:'old-assignment',sessionId:'old-session',projectRoot:project,executionRoot:project,dataRoot:join(legacy,'test-data'),reportRoot:join(legacy,'reports'),env:{},intent:'read',mode:'shared-readonly',status:'leased',cleanup:'on-complete',createdAt:'x'});
      await manager.release(id,'legacy cleanup');expect(store.isolation(id)?.status).toBe('released');await expect(access(legacy)).rejects.toThrow();expect(await readFile(join(compact,'retain.txt'),'utf8')).toBe('must not touch');
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('refuses a mismatched directory worktree path before touching any sibling fixture', async()=>{
    const root=await tempDir(), project=join(root,'project'), sibling=join(root,'synthetic-sibling'), isolationRoot=join(root,'isolations');
    try {
      await mkdir(project);await mkdir(sibling);await writeFile(join(sibling,'keep.txt'),'fixture only');const store=fakeStore(),manager=new ExecutionIsolationManager(store,{root:isolationRoot});
      const lease=await manager.acquire({ticketId:'T',assignmentId:'A',sessionId:'S',projectRoot:project,intent:'write'});expect(lease.mode).toBe('directory');
      await store.updateIsolation(lease.isolationId,record=>({...record,worktreePath:sibling}));
      await expect(manager.release(lease.isolationId,'test')).rejects.toThrow(/租约/);
      expect(await readFile(join(sibling,'keep.txt'),'utf8')).toBe('fixture only');expect(store.isolation(lease.isolationId)?.status).toBe('leased');
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('never falls back to shared read when a version asset root is missing or the configured source is not exact', async () => {
    const root = await tempDir(), source = join(root,'source'), assets = join(root,'assets')
    const git = (...args:string[]) => execFileSync('git',args,{cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    try {
      await mkdir(source); await mkdir(assets)
      git('init','-b','main'); git('config','user.name','Fixture'); git('config','user.email','fixture@example.test')
      await writeFile(join(source,'README.md'),'fixture');git('add','.');git('commit','-m','seed')
      git('remote','add','origin','https://github.com/fixture/isolated.git')
      const store=fakeStore(),manager=new ExecutionIsolationManager(store,{root:join(root,'leases')})
      const req={ticketId:'T1',assignmentId:'A1',sessionId:'S1',projectRoot:assets,sourceCheckoutPath:source,versionRepository:'fixture/isolated',seedCommit:git('rev-parse','HEAD'),intent:'read' as const}
      await expect(manager.acquire({...req,projectRoot:join(root,'missing')})).rejects.toThrow(/项目根|root/i)
      await mkdir(join(source,'nested'))
      await expect(manager.acquire({...req,sourceCheckoutPath:join(source,'nested')})).rejects.toThrow(/Git/)
      await expect(manager.acquire({...req,versionRepository:'fixture/wrong'})).rejects.toThrow(/repository/i)
      expect(store.isolations()).toHaveLength(0)
      const lease=await manager.acquire(req)
      expect(lease.mode).toBe('worktree');expect(lease.repoRoot).toBe(source);expect(lease.projectRoot).toBe(assets)
      await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { state: 'stop-confirmed', requestedAt: 'x', confirmedAt: 'y', reason: 'fixture', requestedBy: 'recovery' } }))
      await manager.release(lease.isolationId,'fixture')
      expect(store.isolation(lease.isolationId)?.status).toBe('released')
      expect(git('worktree','list','--porcelain')).not.toContain(lease.executionRoot.replaceAll('\\','/'))
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('allows only distinct verified version task branches to lease independent worktrees in the same Git repository', async () => {
    const root = await tempDir()
    try {
      const projectRoot=join(root,'repo'), alias=join(root,'alias')
      await mkdir(projectRoot)
      const git=(cwd:string,...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
      git(projectRoot,'init','-b','main')
      git(projectRoot,'config','user.email','fixture@example.test');git(projectRoot,'config','user.name','Fixture')
      await writeFile(join(projectRoot,'README.md'),'seed')
      git(projectRoot,'add','.');git(projectRoot,'commit','-m','seed')
      git(projectRoot,'remote','add','origin','https://github.com/fixture/scoped-work.git')
      const seedCommit=git(projectRoot,'rev-parse','HEAD')
      git(projectRoot,'worktree','add','--detach',alias,seedCommit)
      const store=fakeStore(), manager=new ExecutionIsolationManager(store,{root:join(root,'leases')})
      const req=(id:string,project=projectRoot)=>({ticketId:id,assignmentId:'A-'+id,sessionId:'S-'+id,projectRoot:project,intent:'write' as const,seedCommit,gitScope:{repository:'fixture/scoped-work',branch:'sa/'+id.toLowerCase()}})
      const [a,c]=await Promise.all([manager.acquire(req('T1')),manager.acquire(req('T2'))])
      expect(a.executionRoot).not.toBe(c.executionRoot)
      expect(a.gitScope).toEqual({repository:'fixture/scoped-work',branch:'sa/t1'})
      expect(c.gitScope).toEqual({repository:'fixture/scoped-work',branch:'sa/t2'})
      expect([git(a.executionRoot,'rev-parse','HEAD'),git(c.executionRoot,'rev-parse','HEAD')]).toEqual([seedCommit,seedCommit])
      await expect(manager.acquire({...req('T1',alias),assignmentId:'A3',sessionId:'S3'})).rejects.toThrow(/租约|branch/i)
      await expect(manager.acquire({...req('T3'),gitScope:{repository:'fixture/wrong',branch:'sa/t3'}})).rejects.toThrow(/scope|仓库/i)
      await expect(manager.acquire({...req('T3'),gitScope:{repository:'fixture/scoped-work',branch:'sa/t2'}})).rejects.toThrow(/scope|branch|分支/i)
      await expect(manager.acquire({ticketId:'legacy',assignmentId:'AL',sessionId:'SL',projectRoot,intent:'write'})).rejects.toThrow(/租约/)
      await store.updateIsolation(a.isolationId, lease=>({...lease,stop:{state:'quarantined',reason:'unknown writer',requestedBy:'recovery',requestedAt:'fixture'}}))
      await expect(manager.acquire(req('T3'))).rejects.toThrow(/停止|quarantined|租约/)
      expect(git(projectRoot,'status','--porcelain')).toBe('')
      expect(git(projectRoot,'rev-parse','HEAD')).toBe(seedCommit)
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('retains interrupted test drafts only for retry of the same assignment after confirmed stop', async () => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(join(projectRoot, 'workspace', 'testcases', 'login'), { recursive: true })
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root: join(root, 'isolations') })
      const original = { ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'test' as const }
      const lease = await manager.acquire(original)
      const path = 'workspace/testcases/login/draft.yaml'
      await writeFile(join(lease.executionRoot, path), 'draft: true')
      await writeFile(join(lease.executionRoot, 'workspace/testcases/login/.env'), 'excluded')
      const marker = { reason: 'host recovered', requestedBy: 'recovery' as const, requestedAt: 'x' }
      await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { ...marker, state: 'quarantined' } }))
      await expect(manager.release(lease.isolationId, 'blocked')).rejects.toThrow(/尚未确认停止/)
      expect(await readFile(join(lease.executionRoot, path), 'utf8')).toBe('draft: true')
      await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { ...marker, state: 'stop-confirmed', confirmedAt: 'y' } }))
      await manager.release(lease.isolationId, 'recovered')
      await expect(access(join(lease.executionRoot, path))).rejects.toThrow()
      const reviewer = await manager.acquire({ ...original, assignmentId: 'A2', sessionId: 'S2', intent: 'read' })
      await expect(access(join(reviewer.executionRoot, path))).rejects.toThrow()
      await writeFile(join(projectRoot, path), 'draft: fresh')
      await expect(manager.acquire({ ...original, sessionId: 'S-conflict' })).rejects.toThrow(/草稿与当前项目测试文件冲突/)
      expect(await readFile(join(projectRoot, path), 'utf8')).toBe('draft: fresh')
      await rm(join(projectRoot, path))
      const retry = await manager.acquire({ ...original, sessionId: 'S3' })
      expect(await readFile(join(retry.executionRoot, path), 'utf8')).toBe('draft: true')
      await expect(access(join(retry.executionRoot, 'workspace/testcases/login/.env'))).rejects.toThrow()
      await expect(access(join(projectRoot, path))).rejects.toThrow()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })


  it('uses the pinned version commit for both write and read isolation, not project HEAD', async () => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(projectRoot)
      const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim()
      git(projectRoot, 'init','-b','main'); git(projectRoot,'config','user.email','test@example.com'); git(projectRoot,'config','user.name','Test'); git(projectRoot,'config','commit.gpgsign','false')
      await writeFile(join(projectRoot,'base.txt'),'main'); git(projectRoot,'add','.'); git(projectRoot,'commit','-m','main')
      git(projectRoot,'switch','-c','release/example'); await writeFile(join(projectRoot,'base.txt'),'version'); git(projectRoot,'commit','-am','version')
      const version = git(projectRoot,'rev-parse','HEAD'); git(projectRoot,'switch','main')
      const store = fakeStore(); const manager = new ExecutionIsolationManager(store, { root: join(root,'isolations') })
      const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'write', seedCommit: version })
      expect(git(lease.executionRoot,'rev-parse','HEAD')).toBe(version)
      expect(await readFile(join(lease.executionRoot,'base.txt'),'utf8')).toBe('version')
      const reviewer = await manager.acquire({ ticketId: 'T1', assignmentId: 'A2', sessionId: 'S2', projectRoot, intent: 'read', seedCommit: version })
      expect(reviewer.mode).toBe('worktree')
      expect(reviewer.executionRoot).not.toBe(projectRoot)
      expect(git(reviewer.executionRoot,'rev-parse','HEAD')).toBe(version)
      expect(await readFile(join(projectRoot,'base.txt'),'utf8')).toBe('main')
      await expect(manager.acquire({ ticketId: 'T2', assignmentId: 'A3', sessionId: 'S3', projectRoot, intent: 'read', seedCommit: 'f'.repeat(40) })).rejects.toThrow()
      expect(store.isolations()).toHaveLength(2)
    } finally { await rm(root,{recursive:true,force:true}) }
  })

  it('rejects traversal in identifiers and generated paths', () => {
    expect(() => safeIsolationSegment('../escape', 'Ticket ID')).toThrow('非法路径片段')
    expect(() => assertPathWithin('C:/root', 'C:/root/../escape', '执行工作区')).toThrow('越过隔离根目录')
  })

  it('enables Git long paths for worktree add and remove', () => {
    expect(worktreeGitArgs('add', 'C:/tmp/worktree')).toEqual(['-c', 'core.longpaths=true', 'worktree', 'add', '--detach', 'C:/tmp/worktree', 'HEAD'])
    expect(worktreeGitArgs('remove', 'C:/tmp/worktree')).toEqual(['-c', 'core.longpaths=true', 'worktree', 'remove', 'C:/tmp/worktree'])
  })

  it.each(['dirty', 'detached', 'locked', 'unconfirmed', 'clean'] as const)('retains or safely reclaims a confirmed Git lease (%s)', async state => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(projectRoot)
      const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
      git(projectRoot, 'init', '-b', 'main')
      git(projectRoot, 'config', 'user.name', 'Isolation fixture')
      git(projectRoot, 'config', 'user.email', 'fixture@example.invalid')
      git(projectRoot, 'config', 'commit.gpgsign', 'false')
      await writeFile(join(projectRoot, 'base.txt'), 'baseline')
      git(projectRoot, 'add', '.'); git(projectRoot, 'commit', '-m', 'baseline')
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root: join(root, 'isolations') })
      const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'write' })
      expect(lease.mode).toBe('worktree')
      if (state !== 'unconfirmed') await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { state: 'stop-confirmed', requestedAt: 'x', confirmedAt: 'y', reason: 'fixture', requestedBy: 'recovery' } }))
      if (state === 'dirty') await writeFile(join(lease.executionRoot, 'draft.txt'), 'unhanded draft')
      if (state === 'detached') {
        await writeFile(join(lease.executionRoot, 'base.txt'), 'unhanded commit')
        git(lease.executionRoot, 'add', '.'); git(lease.executionRoot, 'commit', '-m', 'detached work')
      }
      if (state === 'locked') git(projectRoot, 'worktree', 'lock', lease.executionRoot)
      if (state === 'clean') {
        await manager.release(lease.isolationId, 'confirmed')
        expect(store.isolation(lease.isolationId)?.status).toBe('released')
        await expect(access(lease.executionRoot)).rejects.toThrow()
        expect(git(projectRoot, 'worktree', 'list', '--porcelain')).not.toContain('worktree ' + lease.executionRoot.replaceAll('\\', '/'))
      } else {
        await expect(manager.release(lease.isolationId, 'confirmed', false, { force: state === 'unconfirmed' })).rejects.toThrow()
        expect(store.isolation(lease.isolationId)?.status).toBe('leased')
        await expect(access(lease.executionRoot)).resolves.toBeUndefined()
        if (state === 'dirty') expect(await readFile(join(lease.executionRoot, 'draft.txt'), 'utf8')).toBe('unhanded draft')
        if (state === 'detached') expect(await readFile(join(lease.executionRoot, 'base.txt'), 'utf8')).toBe('unhanded commit')
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('retains verified report/data outputs through release, reconcile and port reuse', async () => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(projectRoot)
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root: join(root, 'isolations') })
      const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'write', port: 30491 })
      await writeFile(join(lease.reportRoot, 'report.txt'), 'review result')
      await writeFile(join(lease.dataRoot, 'case.json'), '{"tested":true}')
      await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { state: 'stop-confirmed', requestedAt: 'x', confirmedAt: 'y', reason: 'fixture', requestedBy: 'recovery' } }))
      await manager.release(lease.isolationId, 'confirmed')
      const released = store.isolation(lease.isolationId)
      expect(released?.status).toBe('released')
      expect(released?.retainedOutputs?.roots.map(root => [root.kind, root.files])).toEqual([['data', 1], ['report', 1]])
      const manifest = await readFile(join(lease.reportRoot, '..', 'outputs-retention.json'), 'utf8')
      expect(released?.retainedOutputs?.manifestSha256).toBe(createHash('sha256').update(manifest).digest('hex'))
      expect(JSON.parse(manifest)).toContainEqual({ kind: 'report', path: 'report.txt', bytes: 13, sha256: createHash('sha256').update('review result').digest('hex') })
      await expect(access(lease.executionRoot)).rejects.toThrow()
      await manager.reconcile(new Set())
      expect(await readFile(join(lease.reportRoot, 'report.txt'), 'utf8')).toBe('review result')
      expect(await readFile(join(lease.dataRoot, 'case.json'), 'utf8')).toBe('{"tested":true}')
      await expect(manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot, intent: 'read', port: 30491 })).resolves.toMatchObject({ status: 'leased' })
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('preserves output and keeps lease pending when the port directory is not empty, then recovers safely', async () => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(projectRoot)
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root: join(root, 'isolations') })
      const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'read', port: 30492 })
      await writeFile(join(lease.reportRoot, 'report.txt'), 'retain result')
      await store.updateIsolation(lease.isolationId, row => ({ ...row, stop: { state: 'stop-confirmed', requestedAt: 'x', confirmedAt: 'y', reason: 'fixture', requestedBy: 'recovery' } }))
      const bucket = resolve(lease.reportRoot, '..', '..', '..')
      const marker = join(bucket, 'ports', '30492', 'unexpected.txt')
      await writeFile(marker, 'preserve this')
      await expect(manager.release(lease.isolationId, 'confirmed')).rejects.toThrow()
      expect(store.isolation(lease.isolationId)?.status).toBe('leased')
      expect(await readFile(marker, 'utf8')).toBe('preserve this')
      expect(await readFile(join(lease.reportRoot, 'report.txt'), 'utf8')).toBe('retain result')
      await rm(marker)
      await writeFile(join(lease.reportRoot, 'report.txt'), 'modified after receipt')
      await expect(manager.release(lease.isolationId, 'retry')).rejects.toThrow(/回执不一致|内容已变化/)
      expect(store.isolation(lease.isolationId)?.status).toBe('leased')
      expect(await readFile(join(lease.reportRoot, 'report.txt'), 'utf8')).toBe('modified after receipt')
      await writeFile(join(lease.reportRoot, 'report.txt'), 'retain result')
      await manager.release(lease.isolationId, 'retry')
      expect(store.isolation(lease.isolationId)?.status).toBe('released')
      expect(await readFile(join(lease.reportRoot, 'report.txt'), 'utf8')).toBe('retain result')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('rejects a second concurrent write lease for the same project', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const first = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' })
    await expect(manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: project, intent: 'write' })).rejects.toThrow('写入冲突')
    await manager.release(first.isolationId, 'test')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('retains declared non-Git artifacts after cleanup for the same ticket only', async () => {
    const root = await tempDir()
    try {
      const projectRoot = join(root, 'project')
      await mkdir(join(projectRoot, 'workspace', 'docs'), { recursive: true })
      const manager = new ExecutionIsolationManager(fakeStore(), { root: join(root, 'isolations') })
      const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot, intent: 'write' })
      const analysis = 'workspace/docs/analysis.md'
      await writeFile(join(lease.executionRoot, analysis), 'verified analysis')
      await writeFile(join(lease.executionRoot, 'workspace/.env'), 'not in the handoff')
      expect(await manager.stageDirectoryDeliverables(lease, [analysis, 'workspace/.env', 'workspace/../outside'])).toBe(1)
      expect(await manager.directoryCheckpointPaths(lease)).toEqual([analysis])
      await manager.release(lease.isolationId, 'complete')
      await expect(access(join(lease.executionRoot, analysis))).rejects.toThrow()
      await expect(access(join(projectRoot, analysis))).rejects.toThrow()
      const reviewer = await manager.acquire({ ticketId: 'T1', assignmentId: 'A2', sessionId: 'S2', projectRoot, intent: 'read' })
      expect(reviewer.intent).toBe('read')
      expect(await readFile(join(reviewer.executionRoot, analysis), 'utf8')).toBe('verified analysis')
      const revision = await manager.directoryCheckpointRevision(lease)
      expect(revision).toMatch(/^[a-f0-9]{64}$/)
      expect(await manager.directoryCheckpointRevision(lease, reviewer)).toBe(revision)
      await writeFile(join(reviewer.executionRoot, analysis), 'changed copy')
      await expect(manager.directoryCheckpointRevision(lease, reviewer)).rejects.toThrow('不一致')
      await expect(access(join(reviewer.executionRoot, 'workspace/.env'))).rejects.toThrow()
      const other = await manager.acquire({ ticketId: 'T2', assignmentId: 'A3', sessionId: 'S3', projectRoot, intent: 'write' })
      await expect(access(join(other.executionRoot, analysis))).rejects.toThrow()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reserves ports across read leases and releases the lock', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root })
    const first = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'read', port: 42001 })
    await expect(manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: project, intent: 'read', port: 42001 })).rejects.toThrow('端口 42001')
    await manager.release(first.isolationId, 'test')
    const second = await manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: project, intent: 'read', port: 42001 })
    expect(second.env.DSH_RUN_PORT).toBe('42001')
    await manager.release(second.isolationId, 'test')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('rejects missing or non-directory roots before creating a write lease', async () => {
    const root = await tempDir()
    try {
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root })
      const file = join(root, 'not-a-directory')
      await writeFile(file, 'input')
      const request = { ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', intent: 'write' as const }
      for (const projectRoot of ['', join(root, 'missing'), file]) {
        await expect(manager.acquire({ ...request, projectRoot })).rejects.toThrow('拒绝写入隔离')
      }
      expect(store.isolations()).toHaveLength(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('serializes concurrent requests for one port across two projects', async () => {
    const root = await tempDir()
    const projectA = join(root, 'project-a')
    const projectB = join(root, 'project-b')
    try {
      await Promise.all([mkdir(projectA), mkdir(projectB)])
      const store = fakeStore()
      const manager = new ExecutionIsolationManager(store, { root: join(root, 'leases') })
      const first = { ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: projectA, intent: 'read' as const, port: 42002 }
      const second = { ...first, ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: projectB }
      const [a, b] = await Promise.allSettled([manager.acquire(first), manager.acquire(second)])
      expect(b).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining('端口 42002') }) })
      if (a.status !== 'fulfilled') throw a.reason
      await manager.release(a.value.isolationId, 'test')
      const next = await manager.acquire(second)
      expect(next.port).toBe(42002)
      await manager.release(next.isolationId, 'test')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('copies a non-git project into a disposable directory and cleans it up', async () => {
    const root = await tempDir()
    const project = await tempDir()
    await writeFile(join(project, 'input.txt'), 'isolated')
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root })
    const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'test' })
    expect(lease.mode).toBe('directory')
    expect(await readFile(join(lease.executionRoot, 'input.txt'), 'utf8')).toBe('isolated')
    await manager.release(lease.isolationId, 'test')
    expect(store.isolation(lease.isolationId)?.status).toBe('released')
    await expect(readFile(join(lease.executionRoot, 'input.txt'), 'utf8')).rejects.toThrow()
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('keeps stop-pending/quarantined leases leased until confirmation or force release', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' })
    await store.updateIsolation(lease.isolationId, current => ({
      ...current,
      stop: { state: 'stop-pending', requestedAt: '2026-12-06T00:00:00.000Z', reason: '取消', requestedBy: 'cancel' },
    }))

    await expect(manager.release(lease.isolationId, 'test')).rejects.toThrow('尚未确认停止')
    await expect(manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: project, intent: 'write' }))
      .rejects.toThrow('正在停止')
    expect(store.isolation(lease.isolationId)?.status).toBe('leased')

    await manager.release(lease.isolationId, '人工强制释放', false, { force: true })
    expect(store.isolation(lease.isolationId)?.status).toBe('released')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('reconcile does not release a lease whose stop is unconfirmed', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' })
    await store.updateIsolation(lease.isolationId, current => ({
      ...current,
      stop: { state: 'quarantined', requestedAt: '2026-12-06T00:00:00.000Z', reason: '停止未确认', requestedBy: 'cancel' },
    }))

    await manager.reconcile(new Set())

    expect(store.isolation(lease.isolationId)?.status).toBe('leased')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('reconcile leaves a legacy lease without stop evidence untouched', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' })

    await manager.reconcile(new Set())

    expect(store.isolation(lease.isolationId)?.status).toBe('leased')
    await manager.release(lease.isolationId, 'test')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('reconcile releases only after the stop is confirmed', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const lease = await manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' })
    await store.updateIsolation(lease.isolationId, current => ({
      ...current,
      stop: { state: 'stop-confirmed', requestedAt: '2026-12-06T00:00:00.000Z', confirmedAt: '2026-12-06T00:00:01.000Z', reason: '恢复核验', requestedBy: 'recovery' },
    }))

    await manager.reconcile(new Set())

    expect(store.isolation(lease.isolationId)?.status).toBe('released')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('serializes concurrent write reservations for the same project', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })

    const outcomes = await Promise.allSettled([
      manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: project, intent: 'write' }),
      manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: project, intent: 'write' }),
    ])

    expect(outcomes.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.find(item => item.status === 'rejected')
    expect(rejected && 'reason' in rejected ? String(rejected.reason) : '').toContain('写入冲突')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })

  it('does not serialize write reservations for different projects', async () => {
    const root = await tempDir()
    const first = await tempDir()
    const second = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })

    const leases = await Promise.all([
      manager.acquire({ ticketId: 'T1', assignmentId: 'A1', sessionId: 'S1', projectRoot: first, intent: 'write' }),
      manager.acquire({ ticketId: 'T2', assignmentId: 'A2', sessionId: 'S2', projectRoot: second, intent: 'write' }),
    ])

    expect(leases.map(item => item.status)).toEqual(['leased', 'leased'])
    await rm(root, { recursive: true, force: true })
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  })

  it('does not delete a live lease belonging to another store sharing the temporary root', async () => {
    const root = await tempDir()
    const project = await tempDir()
    try {
      const owner = new ExecutionIsolationManager(fakeStore(), { root })
      const other = new ExecutionIsolationManager(fakeStore(), { root })
      const lease = await owner.acquire({ ticketId: 'foreign', assignmentId: 'assignment', sessionId: 'session', projectRoot: project, intent: 'read' })
      await other.reconcile(new Set())
      await access(lease.reportRoot)
      await access(lease.dataRoot)
      await owner.release(lease.isolationId, 'fixture complete')
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(project, { recursive: true, force: true })
    }
  })

  it('preserves unowned and nonempty directories and cleans only the exact terminal empty residue', async () => {
    const root = await tempDir()
    const project = await tempDir()
    const store = fakeStore()
    const manager = new ExecutionIsolationManager(store, { root, createWorktree: async () => true })
    const bucket = createHash('sha256').update(resolve(project).toLowerCase()).digest('hex').slice(0, 16)
    const orphan = join(root, bucket, 'leases', 'iso-orphan')
    await mkdir(orphan, { recursive: true })
    const uncertain = join(root, bucket, 'leases', 'iso-unknown', 'worktree')
    await mkdir(uncertain, { recursive: true })
    await writeFile(join(uncertain, 'unhanded.txt'), 'retain')
    const orphanReport = join(root, bucket, 'leases', 'iso-report', 'reports')
    await mkdir(orphanReport, { recursive: true })
    await writeFile(join(orphanReport, 'report.txt'), 'retain report')
    const receiptOnly = join(root, bucket, 'leases', 'iso-receipt')
    await mkdir(receiptOnly, { recursive: true })
    await writeFile(join(receiptOnly, 'outputs-retention.json'), 'retain receipt')

    const terminal = await manager.acquire({ ticketId: 'terminal', assignmentId: 'assignment', sessionId: 'session', projectRoot: project, intent: 'read' })
    await manager.release(terminal.isolationId, 'fixture complete')
    await mkdir(terminal.reportRoot, { recursive: true })
    await mkdir(terminal.dataRoot, { recursive: true })

    await manager.reconcile(new Set())

    await expect(access(dirname(terminal.reportRoot))).rejects.toThrow()
    await expect(access(orphan)).resolves.toBeUndefined()
    expect(await readFile(join(uncertain, 'unhanded.txt'), 'utf8')).toBe('retain')
    expect(await readFile(join(orphanReport, 'report.txt'), 'utf8')).toBe('retain report')
    expect(await readFile(join(receiptOnly, 'outputs-retention.json'), 'utf8')).toBe('retain receipt')
    await rm(root, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  })
})
