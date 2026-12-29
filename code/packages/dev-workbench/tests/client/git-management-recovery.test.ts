import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RepositoriesCard } from '../../src/client/modules/GitEnvironment.js'
import type { GitEnvRepositoryList, GitEnvSnapshot } from '../../src/shared/api.js'

const render = (repositories: GitEnvRepositoryList,loading=false) => renderToStaticMarkup(React.createElement(RepositoriesCard,{snapshot:{login:{loggedIn:true}} as GitEnvSnapshot,repositories,loading,onRefresh:()=>{}}))
describe('repository list states',()=>{
  it('distinguishes failed reads from known empty repositories',()=>{
    const failed=render({loggedIn:true,repositories:[],error:'network EOF'})
    expect(failed).toContain('network EOF')
    expect(failed).not.toMatch(/twb-badge[^>]*>0</)
    const empty=render({loggedIn:true,repositories:[],error:''})
    expect(empty).toMatch(/twb-badge[^>]*>0</)
  })
  it('shows one current loading state, not a stale error or a second retry control',()=>{
    const busy=render({loggedIn:true,repositories:[],error:'network EOF'},true)
    expect(busy).not.toContain('network EOF')
    expect(busy).not.toMatch(/twb-badge[^>]*>0</)
    expect(busy).toMatch(/disabled=""/)
  })
})
