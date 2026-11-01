import { describe, expect, it } from 'vitest'
import { sourceDraftErrors } from '../../src/client/modules/Changes.js'

type Draft = Parameters<typeof sourceDraftErrors>[0]

function draft(patch: Partial<Draft['source']> = {}, mappingsJson = '[]'): Draft {
  return { source: { url: 'https://git.example.com/team/project.git', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00', ...patch }, mappings: [], mappingsJson }
}

describe('delivery source form keeps errors next to the field', () => {
  it('accepts a complete configuration', () => {
    expect(sourceDraftErrors(draft())).toEqual({ url: '', branch: '', schedule: '', mappings: '' })
  })

  it('leaves an empty URL to the header hint instead of flagging the field', () => {
    expect(sourceDraftErrors(draft({ url: '   ' })).url).toBe('')
  })

  it('rejects a URL that is not http or https', () => {
    expect(sourceDraftErrors(draft({ url: 'git@example.com:team/project.git' })).url).toContain('http://')
    expect(sourceDraftErrors(draft({ url: 'https://git.example.com/a b.git' })).url).toContain('http://')
  })

  it('asks for a tracking branch', () => {
    expect(sourceDraftErrors(draft({ branch: '  ' })).branch).toContain('跟踪分支')
  })

  it('asks for a check time only when daily check is on', () => {
    expect(sourceDraftErrors(draft({ scheduleEnabled: false, scheduleTime: '' })).schedule).toBe('')
    expect(sourceDraftErrors(draft({ scheduleEnabled: true, scheduleTime: '9:00' })).schedule).toContain('检查时间')
    expect(sourceDraftErrors(draft({ scheduleEnabled: true, scheduleTime: '09:30' })).schedule).toBe('')
  })

  it('explains a broken mapping payload next to the textarea', () => {
    expect(sourceDraftErrors(draft({}, 'not json')).mappings).toContain('格式有误')
    expect(sourceDraftErrors(draft({}, '{"pattern":"src/**"}')).mappings).toContain('JSON 数组')
    expect(sourceDraftErrors(draft({}, '[{"pattern":"src/**"}]')).mappings).toBe('')
  })
})
