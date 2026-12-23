import { assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools/src/json-schema.ts'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { AgentView, EngineCapability, ToolCapabilityDescriptor } from '../../src/shared/api.ts'
import { workbenchToolCapabilities } from '../../src/host/tools.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { capabilityCatalogOf } from '../../src/superagent/host/capabilities.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

const agent: AgentView = {
  agentId: 'agent-developer',
  name: '开发 Agent',
  description: '按方案实现代码',
  domain: 'development',
  tags: ['development', 'code'],
  preset: 'development-engineer',
  assignable: true,
  enabled: true,
  runtimeStatus: 'available',
}

const tool: ToolCapabilityDescriptor = {
  key: 'project',
  name: 'dsh_dev_get_project',
  description: '读取项目',
  inputSchema: { type: 'object', required: ['projectId'] },
  outputSchema: { type: 'object', properties: { project: { type: 'object' } } },
}

const engine: EngineCapability = {
  id: 'pytest',
  name: 'pytest',
  available: true,
  suites: ['api', 'workflow'],
}

describe('Capability Catalog', () => {
  it('normalizes Agent, Tool and Engine into stable, read-only capability views', () => {
    const catalog = capabilityCatalogOf({ agents: [agent], tools: [tool], engines: [engine] })

    expect(catalog.map(item => item.capabilityId)).toEqual([
      'agent:agent-developer',
      'engine:pytest',
      'tool:dsh_dev_get_project',
    ])
    expect(catalog.find(item => item.capabilityId === 'agent:agent-developer')).toMatchObject({
      type: 'agent',
      supportedTasks: ['development', 'code'],
      availability: 'available',
      health: 'healthy',
      owner: 'superagent',
    })
    expect(catalog.find(item => item.capabilityId === 'tool:dsh_dev_get_project')).toMatchObject({
      type: 'tool',
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      availability: 'available',
      owner: 'test-workbench',
    })
    expect(catalog.find(item => item.capabilityId === 'engine:pytest')).toMatchObject({
      type: 'test_engine',
      supportedTasks: ['api', 'workflow'],
      availability: 'available',
      health: 'healthy',
      owner: 'python-runtime',
    })
  })

  it('preserves disabled and unknown health states instead of claiming readiness', () => {
    const catalog = capabilityCatalogOf({
      agents: [{ ...agent, enabled: false, runtimeStatus: 'unknown' }],
      engines: [{ ...engine, available: false }],
    })

    expect(catalog.find(item => item.capabilityId === 'agent:agent-developer')).toMatchObject({
      availability: 'unavailable',
      health: 'unknown',
    })
    expect(catalog.find(item => item.capabilityId === 'engine:pytest')).toMatchObject({
      availability: 'unavailable',
      health: 'unhealthy',
    })
  })
})


describe('Workbench capability adapter', () => {
  it('validates every generated tool schema against the actual pinned DSH runtime validator', async () => {
    const tools = await workbenchToolCapabilities(packageRoot)
    for (const tool of tools) {
      expect(() => assertSupportedJsonSchema(tool.inputSchema), tool.name + ' input').not.toThrow()
      expect(() => assertSupportedJsonSchema(tool.outputSchema), tool.name + ' output').not.toThrow()
    }
  })

  it('publishes the read-only SuperAgent capability catalog Remote', async () => {
    const generated = await import(new URL('../../lib/typert.remote-client.js', import.meta.url).href) as { default: { methods: Record<string, unknown> } }
    expect(generated.default.methods['superagent/getCapabilityCatalog']).toBeDefined()
  })

  it('uses the generated Remote codecs and excludes trusted-client-only endpoints', async () => {
    const tools = await workbenchToolCapabilities(packageRoot)
    const project = tools.find(item => item.key === 'project')

    expect(project?.name).toBe('dsh_dev_get_project')
    expect(project?.inputSchema).toMatchObject({ type: 'object' })
    expect(project?.outputSchema).toBeDefined()
    expect(tools.some(item => item.key === 'createWork')).toBe(false)
  })
})


describe('SuperAgent capability aggregation', () => {
  it('merges Agent records with Workbench-adapted capabilities as a read-only view', async () => {
    const service = Object.create(SuperagentService.prototype) as SuperagentService
    Object.defineProperty(service, 'deps', {
      value: {
        store: { agents: () => [agent] },
        workbench: { capabilityCatalog: async () => capabilityCatalogOf({ tools: [tool] }) },
      },
    })

    const catalog = await service.getCapabilityCatalog()
    expect(catalog.map(item => item.capabilityId)).toEqual([
      'agent:agent-developer',
      'tool:dsh_dev_get_project',
    ])
  })
})
