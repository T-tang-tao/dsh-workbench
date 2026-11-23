import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const superagentIndex = readFileSync(new URL('../../src/superagent/client/index.ts', import.meta.url), 'utf8')
const chatTab = readFileSync(new URL('../../src/superagent/client/ChatTab.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../../src/superagent/client/styles.css', import.meta.url), 'utf8')

describe('SuperAgent center board + right chat layout', () => {
  it('registers the board as a conversation view for orchestrator sessions only', () => {
    // 右栏只在主栏会话界面选中时存在：看板必须是 conversation.view，不能是全局 main 面板。
    expect(superagentIndex).toContain("name: 'conversation.view'")
    expect(superagentIndex).toContain("id: BOARD_VIEW_ID")
    expect(superagentIndex).toContain("label: () => '面板'")
    expect(superagentIndex).toContain('syncBoardView(sessionId)')
    expect(superagentIndex).toContain("sessionId.startsWith('sa-orchestrator-')")
    // 普通会话不注册看板视图。
    expect(superagentIndex).toContain('if (wanted && disposeBoardView === undefined)')
    expect(superagentIndex).toContain('disposeBoardView()')
    expect(superagentIndex).toContain('boardViewSync?.(sessionId)')
  })

  it('opens the board layout when the workbench home hands a task to the orchestrator', () => {
    // 工作首页「交给主控安排」必须直接进入 SuperAgent 布局；不能只打开普通对话。
    expect(superagentIndex).toContain('openBoard: true')
    expect(superagentIndex).toContain('openConversation: true')
  })

  it('renders the conversation in a right sidebar tab instead of a board tab', () => {
    expect(superagentIndex).toContain("kind: CHAT_TAB_KIND")
    expect(superagentIndex).toContain("title: () => '对话'")
    expect(superagentIndex).toContain("children: { 'sa.chat.conversation': { kind: 'single', scope: 'session' } }")
    expect(superagentIndex).toContain('SuperagentChatTab')
    // 旧实现把 SuperagentBoard 注册成右栏 board tab；现在必须移除，避免看板出现两次。
    expect(superagentIndex).not.toContain('BOARD_TAB_ID')
    expect(superagentIndex).not.toContain('BOARD_TAB_KIND')
    expect(superagentIndex).not.toContain("key: BOARD_TAB_ID")
  })

  it('embeds the existing conversation factory instead of a second chat implementation', () => {
    expect(chatTab).toContain("renderFactorySlot(")
    expect(chatTab).toContain("'conversation.content'")
    expect(chatTab).toContain("variant: 'embedded'")
    expect(chatTab).toContain("renderSlot('conversation.session', { view: 'chat' })")
    expect(chatTab).toContain("renderSlot('sa.chat.conversation', {})")
  })

  it('hides the main conversation header/composer while the board view is active', () => {
    for (const selector of [
      '[data-slot="main.conversation"]:has([data-sa-board-view]) header:has([data-slot="conversation.session.header"])',
      '[data-slot="main.conversation"]:has([data-sa-board-view]) header:has([data-slot="conversation.header"])',
      '[data-slot="main.conversation"]:has([data-sa-board-view]) [data-composer-seat]',
    ]) expect(css).toContain(selector)
    expect(css).toContain('.sa-board-view')
    expect(css).toContain('.sa-chat-tab')
  })
})
