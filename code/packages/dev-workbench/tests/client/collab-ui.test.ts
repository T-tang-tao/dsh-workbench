import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('REQ-003~008 客户端接线', () => {
  it('AC-004-001/004 阶段轨道展示全量计划且无当前阶段过滤', async () => {
    const source = await readFile(join(packageRoot, 'src/superagent/client/TicketModal.tsx'), 'utf8')
    expect(source).toContain('topologicalPlan(ticket.plan)')
    expect(source).not.toContain("ticket.plan.filter(step => step.stage === ticket.stage)")
    expect(source).toContain('本阶段无计划步骤')
  })

  it('AC-005-004 交付卡折叠态可点击展开 artifacts 与 coverage', async () => {
    const source = await readFile(join(packageRoot, 'src/superagent/client/collabView.tsx'), 'utf8')
    expect(source).toContain('setOpen(current => ({ ...current, [card.stage]: !expanded }))')
    expect(source).toContain('card.artifacts.map')
    expect(source).toContain('coverageText(card.coverage)')
  })

  it('AC-006-004 项目不可访问时「去处理」禁用并给出原因', async () => {
    const source = await readFile(join(packageRoot, 'src/client/modules/Cockpit.tsx'), 'utf8')
    const projection = await readFile(join(packageRoot, 'src/client/modules/collab.ts'), 'utf8')
    expect(source).toContain('disabled={!accessible(todo.projectId)}')
    expect(source).toContain('该任务所属项目当前不可访问')
    expect(projection).toContain('按最近更新时间')
  })

  it('AC-007-003 审批行用 warn 色类，与 muted 区分', async () => {
    const source = await readFile(join(packageRoot, 'src/superagent/client/fleet/PulseEvents.tsx'), 'utf8')
    expect(source).toContain("row.kind === 'approval' ? statusClass('BLOCKED')")
    expect(source).toContain("{ key: 'approval', label: '审批' }")
    expect(source).toContain('disabled={filter.key === \'approval\' && counts.approval === 0}')
  })

  it('AC-008-003 泳道点点击浮层显示时间/类型/正文', async () => {
    const source = await readFile(join(packageRoot, 'src/superagent/client/fleet/PulseTimeline.tsx'), 'utf8')
    expect(source).toContain('fleet-point-popover')
    expect(source).toContain('item.label')
    expect(source).toContain('item.text')
  })
})
