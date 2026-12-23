import { afterAll, describe, expect, it, vi } from 'vitest'
import { readCanvasPrefs, readPrefs, resolveCanvasResume, writeCanvasPrefs, writePrefs } from '../../src/client/modules/agentCenter/agentCenterPrefs.js'

const memory = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value) },
  removeItem: (key: string) => { memory.delete(key) },
  clear: () => { memory.clear() },
} as unknown as Storage)
afterAll(() => vi.unstubAllGlobals())

describe('Agent Center view preferences', () => {
  it('persists overview sort/filter and favorites without touching business state', () => {
    memory.clear()
    writePrefs(current => ({ ...current, overviewSort: 'name', overviewHealth: 'attention', overviewOnlyMine: true, favorites: ['p1'] }))
    expect(readPrefs()).toMatchObject({ overviewSort: 'name', overviewHealth: 'attention', overviewOnlyMine: true, favorites: ['p1'] })
  })

  it('keeps canvas preferences scoped by project', () => {
    memory.clear()
    writeCanvasPrefs('p1', { layout: 'stage', sort: 'title' })
    writeCanvasPrefs('p2', { layout: 'dependency' })
    expect(readCanvasPrefs('p1')).toMatchObject({ layout: 'stage', sort: 'title' })
    expect(readCanvasPrefs('p2')).toMatchObject({ layout: 'dependency' })
    expect(readCanvasPrefs('missing')).toEqual({})
  })

  it('does not carry the same project ID preferences into another workspace', () => {
    memory.clear()
    writeCanvasPrefs('same', { layout: 'stage', mode: 'history' }, 'D:/workspace-A')
    writeCanvasPrefs('same', { layout: 'dependency' }, 'D:/workspace-B')
    expect(readCanvasPrefs('same', 'D:/workspace-A')).toMatchObject({ layout: 'stage', mode:'history' })
    expect(readCanvasPrefs('same', 'D:/workspace-B')).toEqual({ layout:'dependency' })
    expect(readCanvasPrefs('same', 'D:/workspace-C')).toEqual({})
  })

  it('restores only a saved ticket that still exists inside the exact project board', () => {
    memory.clear()
    writeCanvasPrefs('p', { mode: 'history', selection: { ticketId:'T1', tab:'artifacts' } }, 'W1')
    const board = { project: { id:'p' }, tickets: [{ ticket:{ ticketId:'T1', projectId:'p', status:'COMPLETED' } }] } as never
    expect(resolveCanvasResume('p','W1',board)).toEqual({ ticketId:'T1',tab:'artifacts', readOnly:true })
    expect(resolveCanvasResume('p','W2',board)).toBeUndefined()
    expect(resolveCanvasResume('p','W1',{ project:{id:'other'}, tickets:[] } as never)).toBeUndefined()
    expect(resolveCanvasResume('p','W1',{ project:{id:'p'}, tickets:[{ticket:{ticketId:'T1',projectId:'other',status:'COMPLETED'}}] } as never)).toBeUndefined()
    writeCanvasPrefs('p',{selection:null},'W1')
    expect(resolveCanvasResume('p','W1',board)).toBeUndefined()
  })

  it('falls back to empty preferences when storage is malformed', () => {
    memory.clear()
    memory.set('dsh.agent-center.prefs.v1', '{bad json')
    expect(readPrefs()).toEqual({})
  })
})
