import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, buildProjectInitPrompt, type AgentContext } from '../../src/client/agent.ts'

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

describe('提问可点选（一题一卡、选项优先）', () => {
  it('主控澄清必须一次一题并给出可点选项，不要求用户打字', () => {
    const prompt = buildAgentPrompt({ ...base, handoffMode: 'task', title: '分析登录接口超时' })
    expect(prompt).toContain('一次只问 1 个问题')
    expect(prompt).toContain('可直接点的选项')
    expect(prompt).toContain('不要提需要用户打字作答的开放问题')
  })

  it('建项问答必须带可点选项，并把候选值写进选项', () => {
    const prompt = buildProjectInitPrompt({
      initId: 'init-test', workspaceRoot: 'F:/work', source: 'new', brief: '新建一个项目',
    } as unknown as Parameters<typeof buildProjectInitPrompt>[0])
    expect(prompt).toContain('每轮只问 1 个关键问题')
    expect(prompt).toContain('至少给 2 个可点选项')
    expect(prompt).toContain('不要提需要打字作答的开放问题')
  })
})