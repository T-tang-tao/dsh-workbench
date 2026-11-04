import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toolDescriptor } from '../../src/host/tools.ts'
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
    for (const key of ['reviewSnapshot', 'reviewStatus', 'confirmProductDocument']) {
      expect(() => toolDescriptor(key)).toThrow('not exposed as an Agent Tool')
    }
  })
  it('exposes the project init tools the preset instructs the agent to call', () => {
    expect(toolDescriptor('inspectProjectInit').name).toBe('dsh_dev_inspect_project_init')
    expect(toolDescriptor('prepareProjectInit').name).toBe('dsh_dev_prepare_project_init')
  })
})
