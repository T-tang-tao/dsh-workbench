import { describe, expect, it } from 'vitest'
import { RepositoryIntegrationGate } from '../../src/superagent/host/repository-integration-gate.js'

describe('repository integration gate',()=>{
  it('serializes same repository merges across branches and rechecks queued authority after the first returns', async()=>{
    const gate=new RepositoryIntegrationGate()
    let release!:()=>void
    const blocker=new Promise<void>(resolve=>{release=resolve})
    const events:string[]=[]
    let base='before'
    const first=gate.run('github:fixture/repo',async()=>{events.push('first-start'); await blocker; base='after'; events.push('first-end')})
    const second=gate.run('github:fixture/repo',async()=>{events.push('second-check:'+base); if(base!=='before')throw Error('base moved')})
    const independent=gate.run('github:fixture/other',async()=>{events.push('independent')})
    const reject=expect(second).rejects.toThrow('base moved')
    await independent
    expect(events).toEqual(['first-start','independent'])
    release(); await first; await reject
    expect(events).toEqual(['first-start','independent','first-end','second-check:after'])
    await gate.run('github:fixture/repo',async()=>{events.push('after-failure')})
    expect(events.at(-1)).toBe('after-failure')
  })
})
