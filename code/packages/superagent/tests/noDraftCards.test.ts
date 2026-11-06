import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ORCHESTRATOR_PROMPT } from '../src/host/prompts.ts'
import { registerTools } from '../src/host/tools.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('澄清式需求交互：取消对话任务卡', () => {
  it('客户端不再注册对话任务卡与工具回执槽位', async () => {
    const source = await readFile(join(packageRoot, 'src/client/index.ts'), 'utf8')
    expect(source).not.toContain('conversation.input.dock')
    expect(source).not.toContain('tool.call.toolview')
    expect(source).not.toContain('superagent-draft')
    expect(source).not.toContain('TaskDraftDock')
    expect(source).not.toContain('TaskDraftCard')
  })

  it('任务卡组件文件已移除', () => {
    expect(existsSync(join(packageRoot, 'src/client/TaskDraftDock.tsx'))).toBe(false)
    expect(existsSync(join(packageRoot, 'src/client/TaskDraftCard.tsx'))).toBe(false)
  })

  it('draft 工具只返回草稿文本，不渲染卡片、不建单', () => {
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
    expect(draft?.description).toContain('不会显示任务卡')
    expect(draft?.description).toContain('「通过」')
  })

  it('主控提示词要求先提问再出草稿，确认后才落库', () => {
    expect(ORCHESTRATOR_PROMPT).toContain('一轮问题（最多 4 条')
    expect(ORCHESTRATOR_PROMPT).toContain('回复「通过」')
    expect(ORCHESTRATOR_PROMPT).toContain('不要在对话里渲染卡片或状态条')
  })
})
