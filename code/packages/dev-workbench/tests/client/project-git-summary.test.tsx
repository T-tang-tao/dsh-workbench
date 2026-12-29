import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProjectGitSummary } from '../../src/client/modules/ProjectGitSummary.js'
import type { ProjectGitTopologyView } from '../../src/shared/api.js'

const none = { isRepository: false, dirty: null, branch: '' }
const topology: ProjectGitTopologyView = {
  topology: 'dual', root: none,
  code: { isRepository: true, dirty: false, branch: 'dev', remote: 'https://example.test/code.git' },
  workspace: { isRepository: true, dirty: null, branch: 'main' },
}
describe('project repository status', () => {
  it('shows code and document branches, remote and unknown status without inventing a baseline', () => {
    const html = renderToStaticMarkup(<ProjectGitSummary data={topology} loading={false} onRefresh={vi.fn()} />)
    expect(html).toContain('dev')
    expect(html).toContain('main')
    expect(html).not.toContain('master')
    expect(html).toContain('https://example.test/code.git')
    expect(html).toContain('状态待确认')
    expect(html).toContain('工作区干净')
  })
  it('distinguishes failed, loading, and not-detected Git', () => {
    const failed=renderToStaticMarkup(<ProjectGitSummary loading={false} error="git lookup unavailable" onRefresh={vi.fn()} />)
    expect(failed).toContain('git lookup unavailable')
    expect(failed).toContain('重试')
    expect(failed).not.toContain('未检测到独立仓库')
    const loading=renderToStaticMarkup(<ProjectGitSummary loading={true} onRefresh={vi.fn()} />)
    expect(loading).toContain('正在读取')
    const skip=renderToStaticMarkup(<ProjectGitSummary data={{topology:'skip',root:none,code:none,workspace:none}} loading={false} onRefresh={vi.fn()} />)
    expect(skip).toContain('未检测到独立仓库')
    expect(skip).not.toContain('工作区干净')
  })
})
