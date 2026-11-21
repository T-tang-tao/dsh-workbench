import type {
  AgentView,
  CapabilitySchema,
  CapabilityView,
  ToolCapabilityDescriptor,
} from '../shared/api.ts'
import type { EngineCapability } from '../../shared/api.ts'

const CAPABILITY_VERSION = '1'
const GENERIC_SCHEMA: CapabilitySchema = { type: 'object', additionalProperties: true }

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function agentHealth(agent: AgentView): CapabilityView['health'] {
  if (agent.runtimeStatus === 'available') return 'healthy'
  if (agent.runtimeStatus === 'busy') return 'degraded'
  return 'unknown'
}

function agentCapability(agent: AgentView): CapabilityView {
  return {
    capabilityId: `agent:${agent.agentId}`,
    name: agent.name,
    type: 'agent',
    description: agent.description,
    inputSchema: { ...GENERIC_SCHEMA },
    outputSchema: { ...GENERIC_SCHEMA },
    supportedTasks: unique([agent.domain, ...agent.tags]),
    requiredPermissions: agent.assignable ? ['session:create'] : [],
    supportedScopes: ['project'],
    concurrencyClass: 'agent-worker',
    availability: agent.enabled ? 'available' : 'unavailable',
    health: agentHealth(agent),
    version: CAPABILITY_VERSION,
    owner: 'superagent',
  }
}

function toolCapability(tool: ToolCapabilityDescriptor): CapabilityView {
  return {
    capabilityId: `tool:${tool.name}`,
    name: tool.name,
    type: 'tool',
    description: tool.description,
    inputSchema: tool.inputSchema ? { ...tool.inputSchema } : { ...GENERIC_SCHEMA },
    outputSchema: tool.outputSchema ? { ...tool.outputSchema } : { ...GENERIC_SCHEMA },
    supportedTasks: ['workbench'],
    requiredPermissions: ['workbench:tool'],
    supportedScopes: ['workspace', 'project'],
    concurrencyClass: 'tool',
    availability: 'available',
    health: 'healthy',
    version: CAPABILITY_VERSION,
    owner: 'test-workbench',
  }
}

function engineCapability(engine: EngineCapability): CapabilityView {
  return {
    capabilityId: `engine:${engine.id}`,
    name: engine.name,
    type: 'test_engine',
    description: `Test engine provider: ${engine.name}`,
    inputSchema: { ...GENERIC_SCHEMA },
    outputSchema: { ...GENERIC_SCHEMA },
    supportedTasks: unique(engine.suites),
    requiredPermissions: ['test:execute'],
    supportedScopes: ['project'],
    concurrencyClass: 'test-engine',
    availability: engine.available ? 'available' : 'unavailable',
    health: engine.available ? 'healthy' : 'unhealthy',
    version: CAPABILITY_VERSION,
    owner: 'python-runtime',
  }
}

export interface CapabilityCatalogSources {
  agents?: AgentView[]
  tools?: ToolCapabilityDescriptor[]
  engines?: EngineCapability[]
}

/** Build a deterministic catalog without mutating any source registry or record. */
export function capabilityCatalogOf(sources: CapabilityCatalogSources): CapabilityView[] {
  return [
    ...(sources.agents ?? []).map(agentCapability),
    ...(sources.tools ?? []).map(toolCapability),
    ...(sources.engines ?? []).map(engineCapability),
  ].sort((left, right) => left.capabilityId.localeCompare(right.capabilityId))
}
