import React from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'sa.chat.conversation': { kind: 'single'; scope: 'session' }
  }
}

/**
 * 右栏「对话」tab 的正文。
 *
 * 这里复用 DSH 会话内容工厂的嵌入式视图：tab body 已经位于右侧栏的
 * `SessionProvider` 内，因此 `conversation.content` 使用当前会话，不需要
 * 再创建资源或第二个 SessionProvider。实现与 DSH 内置 ui-subagent 的
 * sidebar chat 保持同一结构；只渲染宿主公开的 slot/factory 契约。
 */
type SlotProps = Record<string, unknown>
type RenderSlot = (name: string, props: SlotProps) => React.ReactNode
type RenderFactorySlot = (name: string, props: SlotProps, options: { slots: Record<string, React.ComponentType<SlotProps>> }) => React.ReactNode
type SessionHook = (selector: (value: any) => unknown) => any

/** 嵌入式对话只显示 chat view，不接管会话头/输入框。 */
function FixedChatConversationView(props: SlotProps) {
  const renderSlot = props.renderSlot as RenderSlot
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

/** 会话内容工厂：根据会话生命周期选择 hero / settling / active 形态。 */
type ConversationSlotPanelProps = {
  sessionId: string
  useSession: SessionHook
  useConversation: SessionHook
  useSessions: SessionHook
  renderFactorySlot: RenderFactorySlot
  readOnly?: boolean
  renderSlot?: RenderSlot
}

/** Terminal init uses the public transcript slot, never the composer factory. */
export function ConversationSlotPanel(props: ConversationSlotPanelProps) {
  if (props.readOnly) return <>{props.renderSlot?.('conversation.session', { view: 'chat' })}</>
  return <EditableConversationSlotPanel {...props} />
}

function EditableConversationSlotPanel(props: ConversationSlotPanelProps) {
  const session = props.useSession(value => value)
  const conversation = props.useConversation(value => value)
  const active = conversation.activeTargets.size > 0 || (!session.blank && !session.awaitingFirstTurn) || session.running
  const shellPhase: 'active' | 'engaging' | 'blank' = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = props.useSessions(state => state.byId[props.sessionId]?.blank)
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  return <>{props.renderFactorySlot(
    'conversation.content',
    { variant: 'embedded', phase: settling ? 'settling' : hero ? 'hero' : 'active', hero },
    { slots: { views: FixedChatConversationView } },
  )}</>
}

/** 右栏 tab body：只把会话内容 slot 挂进来，tab 的类型/标题由 index.ts 注册。 */
export function SuperagentChatTab(props: SlotProps) {
  const renderSlot = props.renderSlot as RenderSlot
  return <div className="sa-chat-tab" data-sa-chat-tab>{renderSlot('sa.chat.conversation', {})}</div>
}
