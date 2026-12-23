import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TopWorkSearch, nextSearchIndex, validateProjectSearchResults } from '../../src/client/TopWorkSearch.js'
import type { Work, WorkPage } from '../../src/shared/api.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
const work = (id:string, projectId:string) => ({ workId:id,title:'同名工作',status:'draft',projectLinks:[{projectId}] } as Work)
describe('top work lookup', () => {
  it('does not accept cross-project results or duplicate identity', () => {
    const good = { items:[work('a','A')], total:1,hasMore:false } as WorkPage
    expect(validateProjectSearchResults(good,'A')).toEqual(good.items)
    expect(()=>validateProjectSearchResults({...good,items:[work('a','B')]},'A')).toThrow()
    expect(()=>validateProjectSearchResults({...good,items:[work('a','A'),work('a','A')]},'A')).toThrow()
  })
  it('uses deterministic keyboard navigation across current results',()=>{
    expect(nextSearchIndex(0,'ArrowDown',3)).toBe(1)
    expect(nextSearchIndex(0,'ArrowUp',3)).toBe(2)
    expect(nextSearchIndex(2,'ArrowDown',3)).toBe(0)
    expect(nextSearchIndex(0,'ArrowDown',0)).toBe(0)
  })
  it('renders an accessible explicit project search trigger and disables absent scope',()=>{
    const props={api:{} as WorkbenchRemote,onOpenWork:()=>{}}
    const active=renderToStaticMarkup(<TopWorkSearch {...props} projectId="A" projectName="项目 A" />)
    expect(active).toContain('aria-label="搜索当前项目工作任务"');expect(active).toContain('aria-expanded="false"')
    const noProject=renderToStaticMarkup(<TopWorkSearch {...props} projectId="" projectName="" />)
    expect(noProject).toContain('disabled=""')
  })
})
