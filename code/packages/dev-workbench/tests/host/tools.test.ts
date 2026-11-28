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
