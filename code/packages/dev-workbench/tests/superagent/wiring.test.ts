import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENT_SEEDS, REVIEWER_AGENT, pickAgentForStep, reviewTargetFor } from '../../src/superagent/host/agents.ts'
import { registerTools } from '../../src/superagent/host/tools.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('审核 Agent 与会话接线', () => {
  it('需求/代码审核 Agent 固定绑定只读审核 preset', () => {
    const requirement = AGENT_SEEDS.find(agent => agent.agentId === REVIEWER_AGENT.requirement)
    const code = AGENT_SEEDS.find(agent => agent.agentId === REVIEWER_AGENT.code)
    expect(requirement?.preset).toBe('requirement-reviewer')
    expect(code?.preset).toBe('code-reviewer')
    expect(requirement?.assignable).toBe(true)
    expect(code?.assignable).toBe(true)
  })

  it('审核步骤强制走审核 Agent，忽略执行侧传入的 agentId', () => {
    const picked = pickAgentForStep(AGENT_SEEDS, {
      stage: 'development',
      role: 'review',
      agentId: 'agent-developer',
    })
    expect(picked?.agentId).toBe(REVIEWER_AGENT.code)

    const requirement = pickAgentForStep(AGENT_SEEDS, { stage: 'requirements', role: 'review' })
    expect(requirement?.agentId).toBe(REVIEWER_AGENT.requirement)
  })

  it('审核目标按阶段判定：需求阶段审需求，其余审代码', () => {
    expect(reviewTargetFor('requirements')).toBe('requirement')
    expect(reviewTargetFor('design')).toBe('code')
    expect(reviewTargetFor('development')).toBe('code')
    expect(reviewTargetFor('testing')).toBe('code')
    expect(reviewTargetFor('delivery')).toBe('code')
  })

  it('cordis 补丁注册了两个审核 preset，供 Agent 会话真正挂载', async () => {
    const patch = await readFile(join(packageRoot, 'cordis.patch.yml'), 'utf8')
    const groups = [...patch.matchAll(/^    - id: preset-([a-z0-9-]+)\r?\n([\s\S]*?)(?=^    - id: |$(?![\s\S]))/gm)]
    for (const preset of ['requirement-reviewer', 'code-reviewer']) {
      const config = groups.find(group => group[1] === preset)?.[2]
      expect(config).toContain("name: '@deepseek-ai/dsh-persona'")
      expect(config).toContain('id: ' + preset)
      const expression = config?.match(/^ {14}prefix: !!js (.+)\r?$/m)?.[1]
      expect(expression).toContain('prompt-packs/presets/' + preset + '.md')
      const persona = await readFile(join(packageRoot, 'prompt-packs', 'presets', preset + '.md'), 'utf8')
      expect(persona).toContain('dsh_superagent_review')
    }
  })

  it('注册的工具集合包含审核提交入口', () => {
    const names: string[] = []
    const ctx = {
      tools: {
        register: (tool: { name: string }) => {
          names.push(tool.name)
          return () => {}
        },
      },
    }
    const service = {} as Parameters<typeof registerTools>[1]
    registerTools(ctx as unknown as Parameters<typeof registerTools>[0], service)
    expect(names).toContain('dsh_superagent_review')
    expect(names).toContain('dsh_superagent_report')
    expect(names).toContain('dsh_superagent_git')
    expect(names).toContain('dsh_superagent_ticket')
  })
})
