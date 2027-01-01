import React from 'react'
import { createRoot } from 'react-dom/client'
import { WorkbenchStore } from '../../packages/dev-workbench/src/client/store.ts'
import { Workbench } from '../../packages/dev-workbench/src/client/Workbench.tsx'
import { domains } from '../../packages/dev-workbench/src/client/navigation.ts'
import { SuperagentBoard } from '../../packages/dev-workbench/src/superagent/client/BoardPanel.tsx'

// An isolated in-memory host. Missing interfaces exercise the normal unavailable state.
const ok = value => Promise.resolve({ ok: true, value })
const project = { id: 'demo', name: '示例项目', path: 'fixture/demo' }
const workspaceRoot = 'fixture'
const counts = {
  projects: 1, pending: 0, requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0,
  coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0,
  implementedCases: 0, pendingReviews: 0, apiDefinitions: 0, apiCases: 0, businessScenarios: 0,
  testPlans: 0, defects: 0, openDefects: 0, openFeedback: 0, openProposals: 0,
}
const cockpit = {
  generatedAt: '2026-12-25T00:00:00Z', projectIds: [project.id], ignoredProjectIds: [],
  projects: [{ ...project, summary: counts, pending: 0, risks: [], errors: [], warnings: [] }],
  todos: [], summary: counts, errors: [], warnings: [],
}
const defaults = ['requirements', 'development', 'testing', 'ui-design', 'release', 'review']
let enabled = defaults, revision = 1
const config = () => ({
  workspaceRoot, projectId: project.id, workspaceRevision: 1, projectRevision: revision,
  workspaceRequestedIds: null, projectRequestedIds: enabled, effectiveRequestedIds: enabled,
  enabled, inherited: false, diagnostics: [], scenarioVersions: [],
})
const workspace = { configured: true, workspaceRoot, pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [project] }
const store = new WorkbenchStore({
  workspace: () => ok(workspace),
  project: () => ok({ project, environments: [], cases: [], defaultEnv: '', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
  cockpit: () => ok(cockpit), tasks: () => ok([]),
  listWorkPage: () => ok({ items: [], total: 0, hasMore: false }), historyPage: () => ok({ items: [], total: 0, offset: 0, limit: 5 }),
  assets: () => ok({ projectId: project.id, generatedAt: '', requirements: [], functionalCases: [],
    defects: [], proposals: [], modules: [], summary: counts, errors: [], warnings: [] }),
  getScenarioComposition: () => ok(config()),
  saveScenarioComposition: input => {
    enabled = input.requestedIds ?? defaults
    revision++
    return ok(config())
  },
})
const settings = { status: 'ready', value: { workspaceRoot, pythonExecutable: 'python' }, revision: 1, writable: false }
const form = { getSnapshot: () => settings, subscribe: () => () => {} }
const team = { boards: async () => [], team: async () => ({ agents: [] }), catalog: async () => [], prompts: async () => ({}), policy: async () => ({}) }
const board = { tickets: [], realtime: 'polling', policyError: '模拟环境不提供策略写入', projectId: project.id, workspace, board: { project, tasks: [], agents: [], assignments: [], approvals: [] } }
const idle = async () => {}
const unavailable = async () => { throw new Error('模拟环境不提供实际建单或消息发送') }
const boardStore = { loadContext: idle, selectProject: idle, orchestratorId: unavailable, createFromDraft: unavailable, ensureOrchestrator: unavailable,
  subscribe: () => () => {}, snapshot: () => board, selectionGeneration: () => 0, projectGuard: () => () => true, connect: idle, attachSession: idle, refresh: idle,
  canCreateScenarioTicket: () => false, loadPolicy: idle, notify: idle, setAutonomy: idle }
const app = createRoot(document.querySelector('#surface'))
const routes = domains.flatMap(domain => domain.sections.map(item => ({ ...item, domain: domain.id })))
routes.push({ id: 'superagent', label: '独立主控看板', domain: 'superagent' })
async function render() {
  const chosen = routes.find(item => item.id === location.hash.slice(1)) ?? routes[0]
  if (chosen.id === 'superagent') {
    app.render(<SuperagentBoard store={boardStore} services={{}} sessionId="fixture" />)
  } else {
    await store.loadWorkspace()
    store.setSection(chosen.id)
    app.render(<Workbench immersive store={store} domain={chosen.domain} form={form}
      navigate={id => store.setSection(id)} agentServices={{ agentCenter: team }} />)
  }
}
render().catch(() => { document.querySelector('#surface').textContent = '原型载入失败' })
