import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, type AgentContext } from '../../src/client/agent.ts'

const base = {
  workspaceRoot: 'F:/work', projectId: 'demo', projectPath: 'F:/work/demo', env: '',
  objective: '建设功能用例', expected: ['生成功能用例'],
} as unknown as AgentContext

describe('测试任务前置引导（F8b）', () => {
  it('产品文档缺失时必须停步并给出中文引导，而不是继续拼用例', () => {
    const prompt = buildAgentPrompt({ ...base, preset: 'dev-workbench' })
    expect(prompt).toContain('产品文档缺失')
    expect(prompt).toContain('先跑产品文档机检')
    expect(prompt).toContain('不得继续生成用例')
    expect(prompt).toContain('功能用例只依赖产品文档')
    expect(prompt).toContain('只有自动化/可执行用例才要求实现存在')
  })

  it('需求任务不注入测试前置，避免越界', () => {
    const prompt = buildAgentPrompt({ ...base, preset: 'requirement-engineer' })
    expect(prompt).not.toContain('不得继续生成用例')
  })
})