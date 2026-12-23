import { afterAll, describe, expect, it, vi } from 'vitest'
import { readWorkCenterPrefs, writeWorkCenterPrefs } from '../../src/client/workCenterPrefs.js'
const memory = new Map<string,string>()
vi.stubGlobal('localStorage', { getItem:key=>memory.get(key)??null, setItem:(key,val)=>memory.set(key,val) } as Storage)
afterAll(()=>vi.unstubAllGlobals())
describe('workspace Work Center restore', () => {
  it('restores exact selected work and filters only for the same workspace, with explicit close persisted', () => {
    writeWorkCenterPrefs('W1',{selectedId:'work-1',query:'待办',statusFilter:'in_progress',priorityFilter:'high',showArchived:true})
    writeWorkCenterPrefs('W2',{selectedId:'work-2',query:'another',statusFilter:'',priorityFilter:'',showArchived:false})
    expect(readWorkCenterPrefs('W1')).toMatchObject({selectedId:'work-1',query:'待办',statusFilter:'in_progress',priorityFilter:'high',showArchived:true})
    expect(readWorkCenterPrefs('W2')).toMatchObject({selectedId:'work-2',query:'another'})
    expect(readWorkCenterPrefs('W3')).toMatchObject({selectedId:'',query:''})
    writeWorkCenterPrefs('W1',{...readWorkCenterPrefs('W1'),selectedId:''})
    expect(readWorkCenterPrefs('W1').selectedId).toBe('')
  })
  it('never restores malformed, unavailable or unscoped preference values', () => {
    writeWorkCenterPrefs('',{selectedId:'secret',query:'',statusFilter:'',priorityFilter:'',showArchived:false})
    expect(readWorkCenterPrefs('').selectedId).toBe('')
    const key=[...memory.keys()][0]; if(key) memory.set(key,'{broken')
    expect(readWorkCenterPrefs('W1').selectedId).toBe('')
  })
})
