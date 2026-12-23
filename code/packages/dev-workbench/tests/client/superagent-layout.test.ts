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
    expect(superagentIndex).toContain('const wanted = !!controlBoardScope(sessionId)')
    // 普通会话不注册看板视图。
    expect(superagentIndex).toContain('if (wanted && disposeBoardView === undefined)')
    expect(superagentIndex).toContain('disposeBoardView()')
    expect(superagentIndex).toContain('boardViewSync?.(sessionId)')
    expect(superagentIndex).toContain('openConversation(bound.sessionId)')
    expect(superagentIndex).toContain('React.createElement(SuperagentBoard')
  })

  it('keeps the board visible in a blank orchestrator session through the hero frame', () => {
    // 宿主在 blank 会话让 DefaultConversationViews 返回 null；看板必须由
    // conversation.hero.frame 的 hoc 层补上，否则空主控会话中间只剩对话。
    expect(superagentIndex).toContain("name: 'conversation.hero.frame'")
    expect(superagentIndex).toContain("id: 'superagent-hero-board'")
    expect(superagentIndex).toContain("'data-sa-hero-frame'")
    expect(superagentIndex).toContain("'data-sa-board-view'")
    expect(css).toContain('.sa-hero-frame[data-sa-hero-frame]')
    expect(css).toContain('.sa-hero-frame[data-sa-hero-frame] > .sa-hero-original')
    expect(css).toContain('.sa-hero-frame { display: contents; }')
  })

  it('opens the board layout when the workbench home hands a task to the orchestrator', () => {
    // 工作首页「交给主控安排」必须直接进入 SuperAgent 布局；不能只打开普通对话。
    expect(superagentIndex).toContain('openBoard: true')
    // 对话由 openBoardTab 打开一次；再调 openConversation 会重复 openSession，主栏与右栏各出现一个对话。
    expect(superagentIndex).not.toContain('openConversation: true')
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

  it('gives the board a definite height chain inside the host conversation scrollport', () => {
    // 宿主在会话活跃时把 .viewArea 设成 flex:1 0 auto / min-height:auto（内容撑高），
    // 此时 height:100% 解析成 auto，内层 .sa-main 拿不到高度、外层滚动又被关掉，
    // 整块看板滚不动（2026-11-23 会话视图改造回归）。看板必须用 flex 定高链，
    // 且外层滚动视口保留兜底，不能写死 overflow:hidden。
    const scrollport = '[data-slot="main.conversation"]:has([data-sa-board-view]) [data-conversation-scroll]'
    const viewArea = `${scrollport} > [data-slot="conversation.session"] > div`
    expect(css).toContain(`${scrollport} {`)
    expect(css).toContain(`${viewArea} {`)
    const block = (selector: string): string => {
      const start = css.indexOf(`${selector} {`)
      expect(start).toBeGreaterThanOrEqual(0)
      return css.slice(start, css.indexOf('}', start))
    }
    expect(block(scrollport)).toContain('overflow-y: auto')
    expect(block(scrollport)).not.toContain('overflow: hidden')
    expect(block(viewArea)).toContain('flex: 1 1 0')
    expect(block(viewArea)).toContain('min-height: 0')
    const board = block('.sa-board-view')
    expect(board).toContain('flex: 1 1 auto')
    expect(board).toContain('height: auto')
    expect(board).toContain('min-height: 0')
    // 内部滚动容器保留：主区与任务栏各自滚动。
    expect(css).toMatch(/\.sa-main \{[^}]*overflow-y: auto/)
    expect(css).toMatch(/\.sa-tasklist \{[^}]*overflow-y: auto/)
  })
})
