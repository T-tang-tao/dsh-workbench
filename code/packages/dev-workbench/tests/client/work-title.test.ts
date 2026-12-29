import { describe, expect, it } from 'vitest'
import { compactGoalTitle, workDisplayHeading } from '../../src/client/workTitle.js'

describe('work title and full goal have separate visual roles', () => {
  it('gives a multi-sentence work goal a concise meaningful heading', () => {
    const goal = '在待办清单验收 Demo 中实现最小离线待办清单：新增、查看、完成、删除任务，页面简洁，数据本地保存。先明确验收标准，再设计、研发、测试和交付；不修改其他项目。'
    const title = compactGoalTitle(goal)
    expect(title).toBe('在待办清单验收 Demo 中实现最小离线待办清单：新增、查看、完成、删除任务，页面简洁，数据本地保存')
    expect(title.length).toBeLessThan(goal.length)
    expect(workDisplayHeading(goal, goal)).toEqual({ title, goal })
    expect(workDisplayHeading(title, goal)).toEqual({ title, goal })
  })
  it('keeps short titles and explicitly named work intact, and truncates only generated long intent headings', () => {
    expect(compactGoalTitle('修复登录超时')).toBe('修复登录超时')
    const explicitlyNamed = '客户订单接口跨账户批量数据迁移验证：保留负责人起草的名称'
    expect(workDisplayHeading(explicitlyNamed, '完整目标')).toEqual({ title: explicitlyNamed, goal: '完整目标' })
    const goal = '😀'.repeat(80)
    expect(Array.from(compactGoalTitle(goal)).length).toBeLessThanOrEqual(64)
    expect(compactGoalTitle(goal).endsWith('…')).toBe(true)
    expect(workDisplayHeading('修复登录超时', '修复登录超时').goal).toBe('')
  })
})
