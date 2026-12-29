import { Markdown } from '../../client/markdown.js'
import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import React, { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { SessionBinding, SessionEventWindow } from '@deepseek-ai/dsh-api-session-controller/client'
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
  historyBinding?: SessionBinding
}

/** Terminal init uses the retained durable event window, never the composer factory. */
export function ConversationSlotPanel(props: ConversationSlotPanelProps) {
  if (props.readOnly) return props.historyBinding?.sessionId === props.sessionId ? <ReadonlyInitTranscript binding={props.historyBinding} /> : <p role="status">暂时无法读取原会话记录，请返回后重试。</p>
  return <EditableConversationSlotPanel {...props} />
}

type HistoryRow = { key: string; seq: number; role: 'user'|'assistant'; text: string }
type TextBlock = { type?: string; text?: string }

/** Only actual durable message body; transient chunks, hidden context, reasoning and tool internals never enter this projection. */
export function readonlyInitMessages(window: SessionEventWindow): HistoryRow[] {
  const rows=new Map<string,HistoryRow>()
  for(const entry of window.entries){
    if(entry.type!=='event')continue
    const event=entry.event
    if(event.type!=='user/message'&&event.type!=='assistant/message')continue
    if(event.surfaceOp!=='append')continue
    if(event.type==='user/message'&&event.data.source.kind!=='user')continue
    const role=event.type==='user/message'?'user':'assistant'
    const message=event.type==='user/message'?event.data:event.data.message
    const blocks=message.content as readonly TextBlock[]
    const text=blocks.filter(block=>block.type==='text'&&typeof block.text==='string').map(block=>block.text!).join('\n')
    if(!text.trim())continue
    const key=role+':'+String(message.id??event.seq)
    const previous=rows.get(key)
    if(!previous||event.seq>previous.seq)rows.set(key,{key,seq:event.seq,role,text})
  }
  return [...rows.values()].sort((a,b)=>a.seq-b.seq||a.key.localeCompare(b.key))
}

function ReadonlyInitTranscript({binding}:{binding:SessionBinding}) {
  const subscribe=useCallback((listener:()=>void)=>binding.eventSource.subscribe(listener),[binding])
  const getSnapshot=useCallback(()=>binding.eventSource.getSnapshot(),[binding])
  const window=useSyncExternalStore(subscribe,getSnapshot,getSnapshot)
  const rows=useMemo(()=>readonlyInitMessages(window),[window])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(false)
  const inFlight=useRef(false)
  const loadOlder=async()=>{
    if(inFlight.current||!window.hasMore)return
    inFlight.current=true;setBusy(true);setError(false)
    try{await binding.session.loadOlder()}catch{setError(true)}finally{inFlight.current=false;setBusy(false)}
  }
  return <section className="twb-init-history-transcript" aria-label="原会话消息记录" tabIndex={0}>
    {window.hasMore&&<button type="button" disabled={busy} onClick={()=>void loadOlder()}>{busy?'正在读取…':'加载更早记录'}</button>}
    {error&&<p role="alert">更早记录读取失败，可重试。</p>}
    {!rows.length ? <p role="status">本页暂无已保存的消息正文。</p> : rows.map(row => {
      const request = row.role === 'user' && /^开发工作台 · 项目初始化会话\r?\n初始化编号：/u.test(row.text)
      const text = redactEvidenceText(row.text)
      if (request) return <details key={row.key} className="twb-init-request">
        <summary>初始化请求原文</summary><pre>{text}</pre>
      </details>
      return <article key={row.key} className="twb-init-history-message" data-role={row.role}>
        <strong>{row.role === 'user' ? '你' : '项目助手'}</strong>
        <Markdown content={text} inertLinks />
      </article>
    })}
  </section>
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
