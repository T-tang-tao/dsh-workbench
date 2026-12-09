import { describe, expect, it } from 'vitest'
import { DEFAULT_SECTIONS, PromptBook } from '../../src/superagent/host/promptBook.ts'
import { Store } from '../../src/superagent/host/store.ts'

function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => { rows.set(key, value) },
      delete: async (key: string) => { rows.delete(key) },
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(rows.get(key))
        rows.set(key, next)
        return next
      },
    }
  }
  return { name: 'dev_workbench_superagent', table, close: async () => undefined }
}

describe('团队提示词版本账本', () => {
  it('保存生成不可变新版本，旧版本不受后续修改影响', async () => {
    const book = new PromptBook(new Store(memoryDomain() as never))
    expect(book.current().revision).toBe(0)
    expect(book.current().sections).toEqual(DEFAULT_SECTIONS)

    const first = await book.save({ baseRevision: 0, sections: { ...DEFAULT_SECTIONS, communication: '先给结论。' }, source: 'panel' })
    expect(first.revision).toBe(1)

    await book.save({ baseRevision: 1, sections: { ...DEFAULT_SECTIONS, communication: '再给证据。' } })
    const history = book.history()
    expect(history.map(item => item.revision)).toEqual([1, 2])
    expect(history[0].sections.communication).toBe('先给结论。')
    expect(book.current().sections.communication).toBe('再给证据。')
  })

  it('baseRevision 过期时拒绝保存，不覆盖新版本', async () => {
    const book = new PromptBook(new Store(memoryDomain() as never))
    await book.save({ baseRevision: 0, sections: DEFAULT_SECTIONS })
    await expect(book.save({ baseRevision: 0, sections: DEFAULT_SECTIONS })).rejects.toThrow(/已更新到 v1/)
    expect(book.history()).toHaveLength(1)
  })

  it('默认文本变化时报告 defaultChanged 与旧默认', async () => {
    const store = new Store(memoryDomain() as never)
    const book = new PromptBook(store)
    await book.save({ baseRevision: 0, sections: DEFAULT_SECTIONS })
    expect(book.defaultChanged().changed).toBe(false)

    await store.putConfig('prompt:builtin', JSON.stringify({ ...DEFAULT_SECTIONS, delivery: '旧默认文本' }))
    const changed = book.defaultChanged()
    expect(changed.changed).toBe(true)
    expect(changed.previous?.delivery).toBe('旧默认文本')
  })

  it('团队规则非空时拼进提示词，空段落被跳过', async () => {
    const book = new PromptBook(new Store(memoryDomain() as never))
    await book.save({ baseRevision: 0, sections: { communication: '先给结论。', ticketScope: '  ', delivery: '证据必须可核查。' } })
    const rules = book.teamRulesSnapshot()
    expect(rules).toEqual({ revision: 1, text: '团队规则：\n- 先给结论。\n- 证据必须可核查。' })

    await book.save({ baseRevision: 1, sections: { communication: '', ticketScope: ' ', delivery: '' } })
    expect(book.teamRulesSnapshot()).toEqual({ revision: 2, text: '' })
    expect(rules.revision).toBe(1)
  })
})
