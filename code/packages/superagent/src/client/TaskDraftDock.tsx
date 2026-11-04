import React, { useEffect, useMemo, useRef, useState } from 'react'
import { collectDrafts, type DraftEntry } from './draft.ts'
import { TaskDraftCard } from './TaskDraftCard.tsx'
import type { SuperagentServices } from './session.ts'
import type { SuperagentStore } from './store.ts'

type ChatSnapshot = {
  legacy?: {
    nodes?: readonly unknown[]
    runningCalls?: readonly unknown[]
  }
}

type ChatReader = <T>(selector: (snapshot: ChatSnapshot) => T) => T

type DockProps = {
  useChat?: ChatReader
  session?: { sessionId?: string }
  sessionId?: string
  store: SuperagentStore
  services: SuperagentServices
}

type BodyProps = DockProps & { useChat: ChatReader }

const EMPTY_NODES: readonly unknown[] = []
const EMPTY_RUNNING: readonly unknown[] = []

function storedTicket(callId: string): string {
  try { return window.localStorage.getItem(`dsh.superagent.draft.${callId}.ticket`) ?? '' } catch { return '' }
}

/** A draft is visible above the composer, outside the scrolling conversation. */
export function TaskDraftDock(props: DockProps) {
  // The dock entry always receives the session standard kit; the guard keeps a
  // stale/foreign registration from crashing the composer.
  if (!props.useChat) return null
  return <DraftDockBody {...props} useChat={props.useChat} />
}

function DraftDockBody({ useChat, session, sessionId, store, services }: BodyProps) {
  const nodes = useChat(snapshot => snapshot.legacy?.nodes ?? EMPTY_NODES)
  const running = useChat(snapshot => snapshot.legacy?.runningCalls ?? EMPTY_RUNNING)
  // The legacy node array is mutated in place by the chat store, so selecting
  // only the array misses cards appended after the dock mounted. The counts are
  // value selectors and force one render per revision.
  const nodeCount = useChat(snapshot => snapshot.legacy?.nodes?.length ?? 0)
  const runningCount = useChat(snapshot => snapshot.legacy?.runningCalls?.length ?? 0)
  const entries = useMemo(
    () => collectDrafts(nodes, running),
    [nodeCount, nodes, running, runningCount],
  )
  const [dismissed, setDismissed] = useState<readonly string[]>([])
  const [delivered, setDelivered] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState('')
  const [collapsed, setCollapsed] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [newCount, setNewCount] = useState(0)
  const latestSeen = useRef('')
  const visible = useMemo(
    // Failed tool calls are history, not actionable cards. Keep them as inline
    // receipts in the conversation and show only usable drafts here.
    () => entries.filter(entry => !dismissed.includes(entry.callId) && (entry.draft || entry.running)),
    [dismissed, entries],
  )
  const active = visible.find(entry => entry.callId === selected) ?? visible[0]

  useEffect(() => {
    if (visible.length === 0) {
      if (selected) setSelected('')
      setNewCount(0)
      latestSeen.current = ''
      return
    }
    const latest = visible[0].callId
    if (!selected || !visible.some(entry => entry.callId === selected)) {
      setSelected(latest)
      setDirty(false)
      latestSeen.current = latest
      return
    }
    // Only a genuinely newer card may steal focus; manual paging must stick.
    // A new card must not replace the one the user is editing. The badge tells
    // the user it arrived; otherwise we bring the latest proposal forward.
    if (latest !== latestSeen.current) {
      latestSeen.current = latest
      if (!dirty) {
        setSelected(latest)
        setCollapsed(false)
      }
    }
  }, [dirty, selected, visible])

  useEffect(() => {
    const latest = entries[0]?.callId
    if (!latest) return
    setNewCount(current => entries.length > 1 ? current + 1 : 0)
  }, [entries.length])

  if (!active) return null

  const targetSession = sessionId || session?.sessionId || ''
  const activeTicket = active ? (delivered[active.callId] ?? storedTicket(active.callId)) : ''
  const index = Math.max(0, visible.findIndex(entry => entry.callId === active.callId))
  const select = (callId: string): void => {
    setSelected(callId)
    setDirty(false)
    setNewCount(0)
    setCollapsed(false)
  }
  const dismiss = (callId: string): void => {
    setDismissed(current => [...current, callId])
    setNewCount(0)
    if (callId === active.callId) {
      const next = visible.find(entry => entry.callId !== callId)
      if (next) setSelected(next.callId)
    }
  }
  const view = (ticketId: string): void => {
    void store.select(ticketId)
    if (targetSession) services.openBoardTab(targetSession)
    setCollapsed(true)
  }

  return (
    <section className="sa-draft-dock" aria-label="任务卡">
      <header className="sa-draft-dock-head">
        <button className="sa-draft-dock-title" onClick={() => setCollapsed(value => !value)} aria-expanded={!collapsed}>
          <span>任务卡</span>
          <em>{visible.length}</em>
          {newCount > 0 && selected !== visible[0]?.callId && <b className="sa-draft-dock-badge">新</b>}
        </button>
        <span className="sa-draft-dock-meta">
          {active.phase === 'preparing'
            ? '主控正在整理…'
            : activeTicket
              ? '已交给 Agent'
              : active.error
                ? '未生成'
                : '等待确认'}
        </span>
        <button className="sa-btn ghost" onClick={() => setCollapsed(value => !value)}>
          {collapsed ? '展开' : '收起'}
        </button>
      </header>

      {!collapsed && (
        <>
          <TaskDraftCard
            key={active.callId}
            callId={active.callId}
            phase={active.phase}
            draft={active.draft}
            variant="dock"
            store={store}
            services={services}
            onDirtyChange={(_callId, value) => setDirty(value)}
            onDismiss={dismiss}
            onView={view}
            onComplete={ticketId => {
              setDelivered(current => ({ ...current, [active.callId]: ticketId }))
              setDirty(false)
              setNewCount(0)
            }}
          />

          {(active.duplicates > 0 || visible.length > 1) && (
            <footer className="sa-draft-dock-foot">
              <span>{active.duplicates > 0 ? `已合并同一需求的 ${active.duplicates} 张重复卡` : '同一会话的多张草稿'}</span>
              {visible.length > 1 && (
                <span className="sa-draft-dock-pager">
                  <button className="sa-btn ghost" disabled={index <= 0} onClick={() => select(visible[index - 1].callId)} aria-label="上一张任务卡">‹</button>
                  <span>{index + 1}/{visible.length}</span>
                  <button className="sa-btn ghost" disabled={index >= visible.length - 1} onClick={() => select(visible[index + 1].callId)} aria-label="下一张任务卡">›</button>
                </span>
              )}
            </footer>
          )}
        </>
      )}
    </section>
  )
}
