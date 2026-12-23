import { describe, expect, it } from 'vitest'
import { resolveWorkSession, visibleWorkConversation } from '../../src/superagent/client/immersiveWorkSession.js'

const a = '3f2947de-9650-4a40-af45-97e30b62b12c'
const b = 'b897a902-a2df-48be-b3e4-a865e792ed58'
const session = 'sa-work-' + a

describe('immersive Work session scope', () => {
  it('requires persisted binding, not a derived session or a previous Work result', () => {
    expect(resolveWorkSession(a, { workId: a })).toBeNull()
    expect(resolveWorkSession(b, { workId: a, mainControl: { sessionId: session } })).toBeNull()
    expect(resolveWorkSession(a, { workId: a, mainControl: { sessionId: 'sa-work-' + b } })).toBeNull()
    expect(resolveWorkSession(a, { workId: a, mainControl: { sessionId: session } })).toBe(session)
  })

  it('cannot reuse a Worker detail across Work changes', () => {
    const detail = { workId: a, sessionId: 'sa-worker-a' }
    expect(visibleWorkConversation(a, session, detail)).toBe('sa-worker-a')
    expect(visibleWorkConversation(b, 'sa-work-' + b, detail)).toBe('sa-work-' + b)
    expect(visibleWorkConversation(b, null, detail)).toBeNull()
  })
})
