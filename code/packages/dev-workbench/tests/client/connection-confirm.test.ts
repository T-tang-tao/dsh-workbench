import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { commitConnection, ConnectionSettings, FirstRunSetup, normalizeWorkspaceRoot, type WorkbenchConfig } from '../../src/client/modules/ConnectionSettings.tsx'

function formWith(value: WorkbenchConfig, mutate = vi.fn(async () => true)): ConfigForm<WorkbenchConfig> {
  const snapshot = { status: 'ready' as const, writable: true, value, revision: 7 }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate,
  } as unknown as ConfigForm<WorkbenchConfig>
}

const defaults: WorkbenchConfig = { workspaceRoot: 'D:/work/project', pythonExecutable: 'python' }
function submitTag(html: string): string {
  const match = html.match(/<button type="submit"[^>]*>/)
  return match?.[0] ?? ''
}

describe('首次设置弹窗允许确认默认值', () => {
  it('预填默认值时保存按钮可用，且不显示「没有需要保存的修改」', () => {
    const html = renderToStaticMarkup(React.createElement(FirstRunSetup, { form: formWith(defaults), onDone: () => {} }))
    const submit = submitTag(html)
    expect(submit).toContain('twb-primary')
    expect(submit).not.toContain('disabled')
    expect(submit).not.toContain('没有需要保存的修改')
  })

  it('确认保存默认值会调用 form.mutate 与 onSaved', async () => {
    const mutate = vi.fn(async () => true)
    const onSaved = vi.fn()
    const form = formWith(defaults, mutate)
    const feedback = await commitConnection({ form, revision: 7, workspaceRoot: ' D:/work/project ', pythonExecutable: 'python', onSaved })
    expect(feedback.kind).toBe('success')
    expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['workspaceRoot'], value: 'D:/work/project' },
      { op: 'set', path: ['pythonExecutable'], value: 'python' },
    ], 7)
    expect(onSaved).toHaveBeenCalledWith('D:/work/project')
  })

  it('回归：项目配置页未改动时保存仍禁用', () => {
    const html = renderToStaticMarkup(React.createElement(ConnectionSettings, { form: formWith(defaults) }))
    expect(submitTag(html)).toContain('disabled')
    expect(submitTag(html)).toContain('没有需要保存的修改')
  })
})

describe('项目数据目录的回显与写入口径', () => {
  it('把重复分隔符收敛成单个，UNC 前缀保留', () => {
    expect(normalizeWorkspaceRoot('D:\\\\Code\\\\dsh-workbench\\\\workspace')).toBe('D:\\Code\\dsh-workbench\\workspace')
    expect(normalizeWorkspaceRoot('  D:/Code//repo  ')).toBe('D:/Code/repo')
    expect(normalizeWorkspaceRoot('\\\\\\\\server\\\\share\\\\repo')).toBe('\\\\server\\share\\repo')
    expect(normalizeWorkspaceRoot('')).toBe('')
  })

  it('回显不再显示转义形态的双反斜杠', () => {
    const form = formWith({ workspaceRoot: 'D:\\\\Code\\\\repo', pythonExecutable: 'python' })
    const html = renderToStaticMarkup(React.createElement(FirstRunSetup, { form, onDone: () => {} }))
    expect(html).toContain('value="D:\\Code\\repo"')
    expect(html).not.toContain('D:\\\\Code')
  })

  it('保存写入归一化后的单分隔符路径', async () => {
    const mutate = vi.fn(async () => true)
    const onSaved = vi.fn()
    const feedback = await commitConnection({ form: formWith({ workspaceRoot: 'D:\\\\Code\\\\repo', pythonExecutable: 'python' }, mutate), revision: 7, workspaceRoot: 'D:\\\\Code\\\\repo', pythonExecutable: 'python', onSaved })
    expect(feedback.kind).toBe('success')
    expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['workspaceRoot'], value: 'D:\\Code\\repo' },
      { op: 'set', path: ['pythonExecutable'], value: 'python' },
    ], 7)
    expect(onSaved).toHaveBeenCalledWith('D:\\Code\\repo')
  })
})