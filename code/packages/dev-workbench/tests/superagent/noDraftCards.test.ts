import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ORCHESTRATOR_PROMPT } from '../../src/superagent/host/prompts.ts'
import { registerTools } from '../../src/superagent/host/tools.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('澄清式需求交互：取消对话任务卡', () => {
  it('客户端不再注册对话任务卡与工具回执槽位', async () => {
    const source = await readFile(join(packageRoot, 'src/superagent/client/index.ts'), 'utf8')
    expect(source).not.toContain('conversation.input.dock')
    expect(source).not.toContain('tool.call.toolview')
    expect(source).not.toContain('superagent-draft')
    expect(source).not.toContain('TaskDraftDock')
    expect(source).not.toContain('TaskDraftCard')
  })

  it('任务卡组件文件已移除', () => {
    expect(existsSync(join(packageRoot, 'src/superagent/client/TaskDraftDock.tsx'))).toBe(false)
    expect(existsSync(join(packageRoot, 'src/superagent/client/TaskDraftCard.tsx'))).toBe(false)
  })

  it('draft 工具普通对话只预览，绑定 Work 只由看板人工确认，不直接建单', () => {
    const tools: { name: string; description: string }[] = []
    const ctx = {
      tools: {
        register: (tool: { name: string; description: string }) => {
          tools.push(tool)
          return () => {}
        },
      },
    }
    registerTools(ctx as never, {} as never)
    const draft = tools.find(item => item.name === 'dsh_superagent_draft')
    expect(draft?.description).toContain('不渲染卡片')
    expect(draft?.description).toContain('普通对话只返回预览')
    expect(draft?.description).toContain('不直接建单')
    expect(draft?.description).toContain('由用户在页面确认')
    expect(draft?.description).toContain('绕开页面')
    expect(draft?.description).toContain('「通过」')
  })

  it('主控提示词要求先提问再出草稿，确认后才落库', () => {
    expect(ORCHESTRATOR_PROMPT).toContain('一次只问 1 个问题')
    expect(ORCHESTRATOR_PROMPT).toContain('可点选项')
    expect(ORCHESTRATOR_PROMPT).toContain('不要提需要用户打字作答的开放问题')
    expect(ORCHESTRATOR_PROMPT).toContain('回复「通过」')
    expect(ORCHESTRATOR_PROMPT).toContain('不要在对话里渲染卡片或状态条')
  })

  // F301：主控会话是只读的（policy.ts 拒绝 dsh_dev_* 写工具），提示词不能承诺
  // 「通过后由主控写入 requirements.yaml」，否则用户确认后必然失败。
  it('主控提示词不再承诺自己写台账，并写明落库由 Worker 或用户完成', () => {
    expect(ORCHESTRATOR_PROMPT).toContain('你是只读会话')
    expect(ORCHESTRATOR_PROMPT).toContain('dsh_dev_create_requirement_draft')
    expect(ORCHESTRATOR_PROMPT).toContain('由有权 Worker 登记或由人工通过工作台正式入口登记')
    expect(ORCHESTRATOR_PROMPT).not.toMatch(/用户明确回复「通过」后，才写入 requirements\.yaml/)
    expect(ORCHESTRATOR_PROMPT).toContain('草稿末尾必须写明采用哪种方式')
  })

  it('两处需求录入提示词都不再让主控直接落库', async () => {
    const composer = await readFile(join(packageRoot, 'src/superagent/client/RequirementComposer.tsx'), 'utf8')
    const draft = await readFile(join(packageRoot, 'src/superagent/client/draft.ts'), 'utf8')
    for (const source of [composer, draft]) {
      expect(source).toContain('落库方式')
      expect(source).toContain('只读')
      expect(source).not.toContain('等我回复「通过」后再写入 draft 需求资产并运行机检')
    }
  })
})
