import { describe, expect, it } from 'vitest'
import { ENTRY_CARDS, entryCard, entryCardContext } from '../../src/client/entryCards.js'

describe('work entry cards', () => {
  it('keeps one card per concrete work goal with unique ids and non-empty expectations', () => {
    expect(ENTRY_CARDS).toHaveLength(6)
    expect(new Set(ENTRY_CARDS.map(card => card.id)).size).toBe(ENTRY_CARDS.length)
    for (const card of ENTRY_CARDS) {
      expect(card.title.length).toBeGreaterThan(0)
      expect(card.expected.length).toBeGreaterThan(0)
      expect(card.objective).toContain('{project}')
      expect(card.description.length).toBeGreaterThan(0)
      // 每个入口都要说清自己是什么工作、默认走哪些阶段，不能都退化成 analysis。
      expect(card.kind.length).toBeGreaterThan(0)
      expect(card.stages[0]).toBe('analysis')
      expect(card.stages.length).toBeGreaterThan(0)
    }
    expect(entryCard('test-design')?.kind).toBe('test-design')
    expect(entryCard('test-design')?.stages).toEqual(['analysis', 'testing'])
    expect(entryCard('change-analysis')?.stages).toEqual(['analysis'])
  })

  it('looks up a card by id and rejects unknown ids', () => {
    expect(entryCard('test-design')?.title).toBe('测试设计')
    expect(entryCard('nope')).toBeUndefined()
  })

  it('maps a card plus a user sentence onto the existing task handoff context', () => {
    const card = entryCard('test-execution')
    expect(card).toBeTruthy()
    const context = entryCardContext(card!, '示例项目', { intent: '  回归登录用例  ', env: 'staging' })
    expect(context.handoffMode).toBe('task')
    expect(context.entryId).toBe('test-execution')
    expect(context.preset).toBe('dev-workbench')
    expect(context.title).toBe('测试执行与分析')
    expect(context.objective).toBe('在「示例项目」执行测试并分析结果')
    expect(context.taskKind).toBe('test-run')
    expect(context.taskStages).toEqual(['analysis', 'testing'])
    expect(context.expected).toEqual([...card!.expected])
    expect(context.intent).toBe('回归登录用例')
    expect(context.env).toBe('staging')
    // expected 与卡片解耦，调用方修改数组不能反向改到卡片定义。
    expect(context.expected).not.toBe(card!.expected)
  })

  it('does not write an empty intent that would render an empty supplement line', () => {
    const context = entryCardContext(entryCard('change-analysis')!, '示例', { intent: '   ' })
    expect('intent' in context).toBe(false)
  })
})
