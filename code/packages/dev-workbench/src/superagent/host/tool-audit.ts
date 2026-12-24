import type { SessionToolAuditView } from '../shared/api.ts'

export interface NativeAuditPageRequest {
  address: { kind: 'session'; sessionId: string }
  maxMessages: number
  throughSeq?: number
  beforeSeq?: number
}
export interface NativeAuditPage {
  cursor: number
  records: readonly { type: string; event: { seq: number; type: string; data: unknown } }[]
  hasMore: boolean
}
export type NativeAuditReader = (request: NativeAuditPageRequest, signal: AbortSignal) => Promise<NativeAuditPage>

const MAX_PAGES = 8
const MAX_EVENTS = 8192
const MAX_CALLS = 512

/** Passive native history projection: never returns inputs, outputs, messages, paths, call IDs or raw errors. */
export async function readNativeToolAudit(sessionId: string, metrics: number | undefined, read?: NativeAuditReader): Promise<SessionToolAuditView> {
  const metricsCalls = typeof metrics === 'number' && Number.isSafeInteger(metrics) && metrics >= 0 ? metrics : null
  const unavailable = (): SessionToolAuditView => ({ sessionId, state: 'unavailable', metricsCalls, observedCalls: null, rows: [] })
  if (!read) return unavailable()
  const calls = new Map<string, { tool: string; callSeq: number }>()
  const results = new Map<string, { resultSeq: number; outcome: 'error' | 'returned' }>()
  const duplicates = new Set<string>()
  const seen = new Set<number>()
  let cursor: number | undefined
  let beforeSeq: number | undefined
  let finished = false
  let invalid = false
  let pages = 0
  const signal = AbortSignal.timeout(8000)
  try {
    for (; pages < MAX_PAGES;) {
      signal.throwIfAborted()
      const page = await read({ address: { kind: 'session', sessionId }, maxMessages: 40, throughSeq: cursor, beforeSeq }, signal)
      if (!Number.isSafeInteger(page.cursor) || page.cursor < -1 || (cursor !== undefined && page.cursor !== cursor)) { invalid = true; break }
      cursor = page.cursor
      pages++
      if (seen.size + page.records.length > MAX_EVENTS) { invalid = true; break }
      let first = Infinity
      for (const entry of page.records) {
        const e = entry.event
        if (entry.type !== 'event' || !e || !Number.isSafeInteger(e.seq) || e.seq < 0 || e.seq > cursor || (beforeSeq !== undefined && e.seq >= beforeSeq) || seen.has(e.seq)) {
          invalid = true; continue
        }
        first = Math.min(first, e.seq)
        seen.add(e.seq)
        if (!e.data || typeof e.data !== 'object') { if (e.type === 'tool/call' || e.type === 'tool/result') invalid = true; continue }
        const data = e.data as { callId?: unknown; name?: unknown; message?: { toolCallId?: unknown; isError?: unknown } }
        if (e.type === 'tool/call') {
          if (typeof data.callId !== 'string' || !data.callId || data.callId.length > 256 || calls.size >= MAX_CALLS) { invalid = true; continue }
          if (calls.has(data.callId)) { duplicates.add(data.callId); invalid = true; continue }
          const tool = typeof data.name === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,95}$/.test(data.name) ? data.name : '未上报'
          if (tool === '未上报') invalid = true
          calls.set(data.callId, { tool, callSeq: e.seq })
        } else if (e.type === 'tool/result') {
          const id = data.message?.toolCallId
          if (typeof id !== 'string' || !id || id.length > 256 || results.size >= MAX_CALLS) { invalid = true; continue }
          if (results.has(id)) { duplicates.add(id); invalid = true; continue }
          results.set(id, { resultSeq: e.seq, outcome: data.message?.isError === true ? 'error' : 'returned' })
        }
      }
      if (!page.hasMore) { finished = true; break }
      if (!Number.isFinite(first) || (beforeSeq !== undefined && first >= beforeSeq)) { invalid = true; break }
      beforeSeq = first
    }
  } catch { if (!pages) return unavailable(); invalid = true }
  if (!pages) return unavailable()
  const rows: SessionToolAuditView['rows'] = [...calls.entries()].map(([id, call]) => {
    const result = results.get(id)
    if (!result || result.resultSeq <= call.callSeq || duplicates.has(id)) return { ...call, outcome: 'unknown' as const }
    return { ...call, ...result }
  }).sort((a, b) => a.callSeq - b.callSeq)
  const complete = finished && !invalid && rows.every(row => row.outcome !== 'unknown')
    && [...results.keys()].every(id => calls.has(id)) && (metricsCalls === null || metricsCalls === rows.length)
  return { sessionId, state: complete ? 'complete' : 'partial', metricsCalls, observedCalls: rows.length, rows }
}
