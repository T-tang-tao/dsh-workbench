import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WorkbenchModeShell } from '../../src/client/WorkbenchModeShell.js'
import { createWorkbenchMode } from '../../src/client/workbenchMode.js'

describe('immersive Workbench mode ownership', () => {
  it('owns the shell only while entered and restores it on each exit', () => {
    const restore = vi.fn()
    const mount = vi.fn(() => restore)
    const mode = createWorkbenchMode(mount)
    expect(mode.active()).toBe(false)
    mode.enter()
    mode.enter()
    expect(mode.active()).toBe(true)
    expect(mount).toHaveBeenCalledTimes(1)
    mode.exit()
    mode.exit()
    expect(restore).toHaveBeenCalledTimes(1)
    mode.enter()
    expect(mount).toHaveBeenCalledTimes(2)
    mode.exit()
    expect(restore).toHaveBeenCalledTimes(2)
  })

  it('returns to the last internal section without opening a native session', () => {
    const restore = vi.fn()
    const mount = vi.fn(() => restore)
    const mode = createWorkbenchMode(mount)
    expect(mode.route()).toBe('workspace')
    mode.enter('agents')
    mode.exit()
    mode.enter()
    expect(mode.route()).toBe('agents')
  })

  it('publishes only actual route changes and lets the shell unsubscribe', () => {
    const mode = createWorkbenchMode(() => () => {})
    const changed = vi.fn()
    const stop = mode.subscribe(changed)
    mode.enter('progress')
    mode.enter('progress')
    mode.enter('settings')
    expect(changed).toHaveBeenCalledTimes(2)
    stop()
    mode.enter('workspace')
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('does not remain active when host registration rejects the shell', () => {
    const mode = createWorkbenchMode(() => { throw new Error('host rejected registration') })
    expect(() => mode.enter('settings')).toThrow('host rejected registration')
    expect(mode.active()).toBe(false)
    expect(mode.route()).toBe('workspace')
  })
})


it('shows first-level workspace actions without repeating the Workbench name', () => {
  const mode = createWorkbenchMode(() => () => {})
  mode.enter('progress')
  const markup = renderToStaticMarkup(React.createElement(WorkbenchModeShell, {
    mode,
    exit: mode.exit,
    renderDomain: () => null,
    renderProgress: () => null,
  }))
  expect(markup).not.toMatch(/>开发工作台</u)
  expect(markup.match(/<nav[^>]*>(.*?)<\/nav>/u)?.[1].match(/<button/gu)).toHaveLength(4)
  expect(markup).toContain('>工作空间</button>')
  expect(markup).toContain('>Agent 中心</button>')
  expect(markup).toContain('>工作台配置</button>')
  expect(markup).toMatch(/<button[^>]+class="twb-mode-return"/u)
  expect(markup).toMatch(/aria-current="page"><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>项目推进<\/button>/u)
  expect(markup).toContain('返回原生界面')
})

it('renders project initialization inside the shell without adding a main navigation entry', () => {
  const restore = vi.fn()
  const mode = createWorkbenchMode(() => restore)
  mode.enter('settings')
  mode.enter('project-init')
  const markup = renderToStaticMarkup(React.createElement(WorkbenchModeShell, {
    mode, exit: mode.exit, renderDomain: () => 'regular page', renderProgress: () => null,
    renderProjectInit: () => 'bound initialization draft',
  }))
  expect(restore).not.toHaveBeenCalled()
  expect(markup).toContain('bound initialization draft')
  expect(markup).not.toContain('regular page')
  expect(markup).toMatch(/aria-current="page"><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>项目推进<\/button>/u)
})

it('bounds the initialization chat independently of the later-loaded generic chat rules', () => {
  const css = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')
  const initHeight = String.raw`\.twb-mode-init-columns\s*>\s*\.twb-mode-init-chat\s*\{`
  expect(css).toMatch(new RegExp(initHeight + String.raw`[^}]*height:\s*max\([^}]*dvh[^}]*overflow:\s*hidden`))
  expect(css).toMatch(new RegExp(initHeight + String.raw`[^}]*height:\s*68dvh`))
  expect(css).toMatch(/\.twb-mode-init-chat\s+\[data-conversation-scroll\]\s*\{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/u)
})

it('retains the DSH 0.3 conversation facet for the embedded session', () => {
  const source = readFileSync(new URL('../../src/superagent/client/ImmersiveProgress.tsx', import.meta.url), 'utf8')
  expect(source).toMatch(/sessions\.retain\([^\n]+facets:\s*\{\s*conversation:\s*true\s*\}/u)
})

it('mounts initialization sessions inside the project progress sidebar even without a registered project', () => {
  const source = readFileSync(new URL('../../src/superagent/client/ImmersiveProgress.tsx', import.meta.url), 'utf8')
  const registration = readFileSync(new URL('../../src/client/index.ts', import.meta.url), 'utf8')
  expect(source).toMatch(/<aside className="twb-progress-list"[\s\S]*?\{props\.initializations\}[\s\S]*?<\/aside>/u)
  expect(registration).toContain('initializations: React.createElement(ProgressInitializations')
  expect(registration).toContain('store.openProjectInitSession(item.sessionId)')
})