import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WorkbenchStore } from '../../src/client/store.js'
import { ADJUST_TIMEOUT_SECONDS, AdjustTimeoutNotice, ProjectInitPanel } from '../../src/client/modules/ProjectInitPanel.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { ProjectInitDraft, ProjectInitPlan, ProjectInitProgress } from '../../src/shared/api.js'

/**
 * 修复阶段回归：项目初始化草稿面板。
 * 对应反馈 FB-20261031-002 / 003 / 005 / 020 / 046 / 047 / 048。
 */
const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

const git = { isRepository: false, dirty: null, branch: '' }

function draftOf(): ProjectInitDraft {
  return {
    mode: 'unified', projectId: 'new-project', name: '新项目',
    projectRoot: 'C:/workspace/new-project', assetsDir: 'C:/workspace/new-project/workspace',
    projectRootRelative: 'new-project', assetsDirRelative: 'new-project/workspace',
    acquisition: 'empty', workspaceGit: 'init', projectGit: 'init', remoteUrl: '', branch: '',
    localCodePath: '', sourceRepo: 'code',
    requirementDraft: { title: '初始化订单服务', description: '建立项目骨架', moduleId: 'order', acceptance: '项目可以通过工作台打开' },
    verification: [], existingManifest: false, manifestPath: '', sourcePath: '', publishStrategy: 'publish', expectedRevision: 'workspace-1',
  }
}

function planOf(overrides: Partial<ProjectInitPlan> = {}): ProjectInitPlan {
  return {
    schemaVersion: 1, initId: 'init-1', expectedRevision: 'workspace-1', planDigest: 'digest-0123456789abcdef', createdAt: '',
    draft: draftOf(),
    detected: {
      sourcePath: '', sourceExists: false, sourceIsDirectory: false, manifestPath: '', existingProjectId: '',
      existingProjectRoot: '', existingAssetsDir: '', hasCode: false, hasWorkspace: false, projectGit: git, workspaceGit: git,
    },
    actions: { create: [], clone: '', preserve: [], never: [] }, warnings: [], blockingIssues: [],
    ...overrides,
  } as unknown as ProjectInitPlan
}

async function loadStore(status: ProjectInitProgress, remote: Record<string, unknown> = {}): Promise<WorkbenchStore> {
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', revision: 'workspace-1', projects: [] }),
    getProjectInitStatus: () => ok(status),
    ...remote,
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: 'C:/workspace', source: 'unified', brief: '新建项目', path: '', remoteUrl: '', branch: '', assetsDir: draftOf().assetsDir })
  await store.refreshProjectInit('init-1')
  return store
}

async function renderPanel(status: ProjectInitProgress, remote: Record<string, unknown> = {}): Promise<string> {
  return renderStore(await loadStore(status, remote))
}

function renderStore(store: WorkbenchStore): string {
  return renderToStaticMarkup(React.createElement(ProjectInitPanel, { store, services: {} as AgentServices }))
}

const prepared = (overrides: Partial<ProjectInitProgress> = {}): ProjectInitProgress => ({
  initId: 'init-1', state: 'prepared', stage: 'validating-plan',
  stages: ['validating-plan', 'publishing', 'registering'], plan: planOf(), planDigest: 'digest-0123456789abcdef',
  expectedRevision: 'workspace-1', updatedAt: '2026-10-31T10:00:00+08:00', error: '', cancelRequested: false,
  ...overrides,
})

describe('项目初始化草稿面板（修复阶段）', () => {
  it('does not call a blocked plan ready for initialization', async () => {
    const plan = planOf({ blockingIssues: ['项目资产格式不符合要求'] })
    const html = await renderPanel(prepared({ plan }))
    expect(html).toContain('待解决阻塞项')
    expect(html).toContain('方案存在阻塞项，解决后才能初始化。')
    expect(html).not.toContain('方案已就绪，确认后才会创建或修改项目文件。')
    expect(html).toMatch(/aria-label="确认并初始化"[^>]*disabled/)
  })

  it('不再提供业务需求编辑区，改为说明台账保持空骨架', async () => {
    const html = await renderPanel(prepared())
    // FB-20261031-002：初始化只做工程事务，面板不能引导用户写业务需求。
    expect(html).not.toContain('第一条需求草稿')
    expect(html).not.toContain('aria-label="初始化需求标题"')
    expect(html).not.toContain('twb-init-requirement-fields')
    expect(html).toContain('初始化不写业务需求，也不做首次提交')
  })

  it('展示远端布局、文档来源与文档远端，而不是首条需求', async () => {
    const draft: ProjectInitDraft = {
      ...draftOf(),
      acquisition: 'clone',
      remoteLayout: 'project-root',
      docsSource: 'clone',
      docsRemoteUrl: 'https://git.example.com/team/docs.git',
      docsBranch: 'main',
    }
    const plan = planOf({
      draft,
      actions: { create: [], clone: 'https://git.example.com/team/code.git', docsClone: 'https://git.example.com/team/docs.git', preserve: [], never: [] },
    })
    const html = await renderPanel(prepared({ plan, planDigest: plan.planDigest }))
    expect(html).toContain('aria-label="初始化远端布局"')
    expect(html).toContain('aria-label="初始化文档来源"')
    expect(html).toContain('aria-label="初始化文档远端地址"')
    expect(html).toContain('https://git.example.com/team/docs.git')
    expect(html).not.toContain('第一条需求')
  })

  it('显示未确认、按默认值补上的决定', async () => {
    // FB-20261031-005：跳过题必须留下「待定」痕迹。
    const plan = planOf({ pendingDecisions: [{ field: 'branch', label: '分支', value: 'main' }] } as unknown as Partial<ProjectInitPlan>)
    const html = await renderPanel(prepared({ plan }))
    expect(html).toContain('1 项决定未经你确认，暂用默认值')
    expect(html).toContain('分支')
    expect(html).toContain('待定，未确认')
    expect(html).toContain('1 项按默认值待定')
    expect(html).toContain('已核对并接受当前方案的')
    expect(html).toMatch(/aria-label="确认并初始化"[^>]*disabled/)
    expect(html).toContain('twb-init-footer')
  })

  it('常驻展示可核对的方案摘要与数据版本', async () => {
    // FB-20261031-047
    const html = await renderPanel(prepared())
    expect(html).toContain('方案摘要')
    expect(html).toContain('digest-01234')
    expect(html).toContain('数据版本')
    expect(html).toContain('workspace-1')
  })

  it('结果区如实说明未执行项与业务需求归属', async () => {
    // FB-20261031-002/003：不能声明「没有未执行项」，也不能暗示已写需求或已提交。
    const html = await renderPanel(prepared({
      state: 'completed', stage: 'completed',
      result: {
        initId: 'init-1', state: 'completed', projectId: 'new-project', projectName: '新项目',
        projectRoot: 'C:/workspace/new-project', assetsDir: 'C:/workspace/new-project/workspace',
        createdFiles: [], sourceStatus: '', gitStatus: { project: git, assets: git },
        requirementId: '', requirementPath: '', validations: [],
        notExecuted: ['未登记业务需求：需求台账保持空骨架，业务需求请进入项目后单独登记', '未执行首次提交：初始化不创建 Git 提交，需要时请确认后自行提交'],
        warnings: [], errors: [], registered: true,
      },
    } as unknown as Partial<ProjectInitProgress>))
    expect(html).toContain('本次只完成工程初始化')
    expect(html).toContain('已执行')
    expect(html).not.toContain('不可执行')
    expect(html).toContain('业务需求请进入项目后单独登记')
    expect(html).toContain('空骨架')
    expect(html).not.toContain('没有未执行项')
    expect(html).not.toContain('<dt>首条需求</dt>')
    expect(html).not.toContain('首条需求')
  })

  it('取消后在终态给出独立完成信息，并禁用后续动作', async () => {
    // FB-20261031-046 + FB-20261031-020
    const html = await renderPanel(prepared({
      state: 'cancelled', stage: 'cancelled', error: '用户在执行前取消了初始化，未创建或修改任何项目文件',
      // Cancellation time is rendered in the host's local timezone, so use a local-time fixture.
      cancelledAt: new Date(2026, 9, 31, 10, 20, 30).toISOString(),
    } as unknown as Partial<ProjectInitProgress>))
    expect(html).toContain('初始化已取消')
    expect(html).toContain('取消时间')
    expect(html).toContain('2026-10-31 10:20:30')
    expect(html).toContain('未创建或修改任何项目文件，项目未登记')
    expect(html).not.toContain('已请求取消')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*调整方案/s)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*仅分析/s)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*取消初始化/s)
  })

  it('看门狗超时给出重试与撤回两个入口', () => {
    // FB-20261031-006：重试=再发一次同样的调整请求；撤回=不再等新方案。
    const html = renderToStaticMarkup(React.createElement(AdjustTimeoutNotice, { digest: 'digest-0123456789abcdef', busy: false, onRetry: () => {}, onRetract: () => {} }))
    expect(ADJUST_TIMEOUT_SECONDS).toBe(45)
    expect(html).toContain('超过 45 秒没有收到新方案')
    expect(html).toContain('digest-01234')
    expect(html).toContain('重试发送')
    expect(html).toContain('撤回调整')
    expect(html).not.toContain('disabled=""')
  })

  it('撤回调整走 store.clearPlanInvalidation，恢复可执行资格', async () => {
    const store = await loadStore(prepared())
    store.invalidateProjectInitPlan('init-1')
    expect(store.getSnapshot().projectInit?.planInvalidated).toBe(true)
    expect(renderStore(store)).toContain('撤回调整')
    store.clearPlanInvalidation('init-1')
    expect(store.getSnapshot().projectInit?.planInvalidated).toBe(false)
    const html = renderStore(store)
    expect(html).not.toContain('方案正在更新')
    expect(html).not.toContain('撤回调整')
    expect(html).toMatch(/<button[^>]*aria-label="确认并初始化"[^>]*>(?:(?!<\/button>).)*确认并初始化/s)
  })

  it('取消失败时不谎报成功，错误可见', async () => {
    // FB-20261031-007：store 把后端错误收进 session.error，面板必须按快照报错而不是提示「已请求取消」。
    const store = await loadStore(prepared(), {
      cancelProjectInit: () => Promise.resolve({ ok: false, error: { message: 'Initialization status does not exist: C:/workspace/.dev-workbench/project-init/init-1/status.json' } }),
    })
    await store.cancelProjectInit('init-1')
    const snapshot = store.getSnapshot()
    expect(snapshot.error).toContain('初始化会话状态不存在')
    expect(snapshot.projectInit?.status?.state).toBe('prepared')
    const html = renderStore(store)
    expect(html).toContain('初始化会话状态不存在')
    expect(html).not.toContain('已请求取消')
    expect(html).toContain('等待确认')
  })

  it('问题卡未就绪时给出等待提示而不是空白', async () => {
    // FB-20261031-048
    const html = await renderPanel(prepared({ plan: undefined } as unknown as Partial<ProjectInitProgress>))
    expect(html).toContain('等待初始化方案')
    expect(html).toContain('如果左侧已有问题卡，请先回答')
    expect(html).not.toContain('方案已就绪')
    expect(html).toMatch(/aria-label="确认并初始化"[^>]*disabled/)
  })
})

it('restored unknown initialization cannot send or cancel before its exact status is verified', async () => {
 const store=await loadStore(prepared())
 const snapshot=store.getSnapshot()
 const restored={...snapshot,projectInit:{...snapshot.projectInit!,status:undefined,newlyStarted:false}}
 const facade={...store,getSnapshot:()=>restored,subscribe:store.subscribe} as unknown as WorkbenchStore
 const html=renderStore(facade)
 for(const label of ['调整方案','仅分析','取消初始化']){
   const match=html.match(new RegExp('<button(?=[^>]*disabled)[^>]*>(?:(?!</button>).)*'+label+'</button>','s'))
   expect(match,label).toBeTruthy()
 }
})
