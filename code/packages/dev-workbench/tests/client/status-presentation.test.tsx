import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { presentStatus, Status, type StatusNamespace } from '../../src/client/ui.js'
import { WorkStatusBadge } from '../../src/client/WorkCenter.js'
import { toneOf } from '../../src/client/modules/agentCenter/AgentCenterCommon.js'

const stylesSource = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')

describe('namespaced status presentation',()=>{
  it('distinguishes business completion from process success and formal acceptance',()=>{
    expect(presentStatus('completed','work')).toEqual({label:'已完成',tone:'green'})
    expect(presentStatus('succeeded','execution')).toEqual({label:'执行成功',tone:'blue'})
    expect(presentStatus('PASS','acceptance')).toEqual({label:'已验收',tone:'green'})
    expect(presentStatus('future_state','work')).toEqual({label:'未知状态',tone:'gray'})
    expect(renderToStaticMarkup(<WorkStatusBadge status="completed"/>)).toBe(renderToStaticMarkup(<Status value="completed" namespace="work"/>))
    expect(toneOf('SUCCEEDED')).toBe('blue');expect(toneOf('CANCELLED')).toBe('gray')
  })
  it('keeps waiting and failure separate and unknown states neutral',()=>{
    expect(presentStatus('REVIEW','ticket').tone).toBe('amber')
    expect(presentStatus('FAILED','ticket').tone).toBe('red')
    expect(presentStatus('unknown','execution')).toEqual({label:'未知状态',tone:'gray'})
  })
  it('renders routine and transitional states quietly while emphasizing actionable abnormal states',()=>{
    const quietCases: Array<{ value: string; namespace?: StatusNamespace; tone: string }> = [
      { value: 'draft', namespace: 'work', tone: 'gray' },
      { value: 'ready', namespace: 'work', tone: 'blue' },
      { value: 'in_progress', namespace: 'work', tone: 'blue' },
      { value: 'completed', namespace: 'work', tone: 'green' },
      { value: 'canceled', namespace: 'work', tone: 'gray' },
      { value: 'future_state', namespace: 'work', tone: 'gray' },
      { value: 'queued', namespace: 'execution', tone: 'amber' },
      { value: 'starting', namespace: 'execution', tone: 'blue' },
      { value: 'running', namespace: 'execution', tone: 'blue' },
      { value: 'succeeded', namespace: 'execution', tone: 'blue' },
      { value: 'completed', namespace: 'execution', tone: 'blue' },
      { value: 'passed', namespace: 'execution', tone: 'green' },
      { value: 'stopping', namespace: 'execution', tone: 'amber' },
      { value: 'cancelling', namespace: 'execution', tone: 'amber' },
      { value: 'cancelled', namespace: 'execution', tone: 'gray' },
      { value: 'skipped', namespace: 'execution', tone: 'gray' },
      { value: 'unknown', namespace: 'execution', tone: 'gray' },
      { value: 'pass', namespace: 'acceptance', tone: 'green' },
      { value: 'skipped', namespace: 'acceptance', tone: 'gray' },
      { value: 'created', namespace: 'ticket', tone: 'gray' },
      { value: 'planning', namespace: 'ticket', tone: 'amber' },
      { value: 'ready', namespace: 'ticket', tone: 'gray' },
      { value: 'assigned', namespace: 'ticket', tone: 'amber' },
      { value: 'in_progress', namespace: 'ticket', tone: 'blue' },
      { value: 'paused', namespace: 'ticket', tone: 'gray' },
      { value: 'completed', namespace: 'ticket', tone: 'green' },
      { value: 'cancelled', namespace: 'ticket', tone: 'gray' },
      { value: 'draft', tone: 'amber' },
      { value: 'queued', tone: 'amber' },
      { value: 'stopping', tone: 'amber' },
      { value: 'cancelling', tone: 'amber' },
    ]
    for (const item of quietCases) {
      const html = renderToStaticMarkup(<Status value={item.value} namespace={item.namespace} />)
      expect(html).toContain('data-status-emphasis="quiet"')
      expect(html).toContain('twb-status-quiet')
      expect(html).not.toContain('twb-status-attention')
      expect(html).toContain(`twb-tone-${item.tone}`)
    }

    const attentionCases: Array<{ value: string; namespace?: StatusNamespace; tone: string }> = [
      { value: 'waiting_human', namespace: 'work', tone: 'amber' },
      { value: 'blocked', namespace: 'work', tone: 'red' },
      { value: 'failed', namespace: 'work', tone: 'red' },
      { value: 'failed', namespace: 'execution', tone: 'red' },
      { value: 'error', namespace: 'execution', tone: 'red' },
      { value: 'blocked', namespace: 'execution', tone: 'red' },
      { value: 'cleanup-failed', namespace: 'execution', tone: 'red' },
      { value: 'interrupted', namespace: 'execution', tone: 'amber' },
      { value: 'orphaned', namespace: 'execution', tone: 'amber' },
      { value: 'timed_out', namespace: 'execution', tone: 'red' },
      { value: 'rejected', namespace: 'execution', tone: 'red' },
      { value: 'pending', namespace: 'acceptance', tone: 'amber' },
      { value: 'review', namespace: 'acceptance', tone: 'amber' },
      { value: 'needs_review', namespace: 'acceptance', tone: 'amber' },
      { value: 'incomplete', namespace: 'acceptance', tone: 'amber' },
      { value: 'failed', namespace: 'acceptance', tone: 'red' },
      { value: 'review', namespace: 'ticket', tone: 'amber' },
      { value: 'blocked', namespace: 'ticket', tone: 'red' },
      { value: 'failed', namespace: 'ticket', tone: 'red' },
      { value: 'pending-agent', tone: 'amber' },
      { value: 'warn', tone: 'amber' },
      { value: 'cleanup-failed', tone: 'red' },
    ]
    for (const item of attentionCases) {
      const html = renderToStaticMarkup(<Status value={item.value} namespace={item.namespace} />)
      expect(html).toContain('data-status-emphasis="attention"')
      expect(html).toContain('twb-status-attention')
      expect(html).not.toContain('twb-status-quiet')
      expect(html).toContain(`twb-tone-${item.tone}`)
    }
  })
  it('keeps routine badges visually neutral in CSS and removes decorative left stripes',()=>{
    expect(stylesSource).toContain('.twb .twb-badge[class*="twb-tone-"], .twb-badge[class*="twb-tone-"] { color: var(--twb-muted); background: var(--twb-soft); border-color: var(--twb-border); }')
    expect(stylesSource).toContain('.twb .twb-badge.twb-tone-amber, .twb .twb-badge.twb-tone-red, .twb-badge.twb-tone-amber, .twb-badge.twb-tone-red { color: var(--twb-tone);')
    expect(stylesSource).toContain('.twb .twb-badge.twb-status-quiet, .twb-badge.twb-status-quiet { color: var(--twb-muted); background: var(--twb-soft); border-color: var(--twb-border); }')
    expect(stylesSource).not.toMatch(/\.twb-req-version-active\s*\{[^}]*border-left/)
    expect(stylesSource).not.toMatch(/\.twb-work-run-list\s*>\s*li\.is-failed\s*\{[^}]*border-left/)
    expect(stylesSource).toContain('.twb-work-run-error')
    expect(stylesSource).toContain('.twb-work-run-timeline')
  })
})
