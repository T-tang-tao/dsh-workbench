import { describe, expect, it } from 'vitest'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord, WorkProjectAccessResolver } from '../../src/work/model.ts'
import type { LegacyTicketSnapshot } from '../../src/shared/ports.ts'

function setup(access?: WorkProjectAccessResolver, legacy?: () => Promise<LegacyTicketSnapshot[]>) {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => { records.delete(id) },
  }
  let tick = 0
  const clock = () => new Date(Date.UTC(2026, 10, 28) + tick++ * 1000).toISOString()
  return { records, service: new WorkService(repository, clock, undefined, legacy, access) }
}

async function seed(service: WorkService, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await service.create({
      idempotencyKey: `pagination-seed-${String(index).padStart(4, '0')}`,
      title: `工作任务 ${String(index).padStart(3, '0')}`,
      goal: '验证服务端分页与过滤',
      priority: index % 2 === 0 ? 'high' : 'normal',
    })
  }
}

describe('WorkService 列表分页', () => {
  it('opts in to a single read-only batch of direct execution links, excluding denied projects', async () => {
    let calls=0, snapshots:LegacyTicketSnapshot[]=[]
    const {service}=setup(async input=>input.projectId!=='denied',async()=>{calls++;return snapshots})
    await seed(service,2)
    const items=(await service.listPage()).items
    const owner=items[0], other=items[1]
    const base={title:'Paused',status:'PAUSED',stage:'requirements',revision:1,createdAt:owner.createdAt,updatedAt:owner.updatedAt,waitingOn:'human'}
    snapshots=[{...base,ticketId:'visible',projectId:'allowed',links:[{kind:'work',id:owner.workId,title:owner.title}]},{...base,ticketId:'hidden',projectId:'denied',links:[{kind:'work',id:other.workId,title:other.title}]}]
    const page=await service.listPage({includeExecutionLinks:true})
    expect(calls).toBe(1)
    expect(page.executionLinks?.map(link=>[link.workId,link.ticketId,link.status])).toEqual([[owner.workId,'visible','PAUSED']])
    expect(page.items.find(w=>w.workId===owner.workId)?.status).toBe('draft')
    expect((await service.listPage()).executionLinks).toBeUndefined()
    expect(calls).toBe(1)
  })

  it('keeps the Work page readable when execution projection is unavailable', async()=>{
    const {service}=setup(undefined,async()=>{throw Error('host unavailable')})
    await seed(service,1)
    const page=await service.listPage({includeExecutionLinks:true})
    expect(page.items).toHaveLength(1)
    expect(page.executionLinksUnavailable).toBe(true)
    expect(page.executionLinks).toBeUndefined()
  })

  it('walks every Work exactly once beyond the first 100 rows', async () => {
    const { service } = setup()
    await seed(service, 120)

    const first = await service.listPage({ limit: 100 })
    expect(first.items).toHaveLength(100)
    expect(first.hasMore).toBe(true)
    expect(first.total).toBe(120)
    expect(first.nextCursor).toBeTruthy()

    const second = await service.listPage({ limit: 100, cursor: first.nextCursor })
    expect(second.items).toHaveLength(20)
    expect(second.hasMore).toBe(false)
    expect(second.nextCursor).toBeUndefined()

    const ids = new Set([...first.items, ...second.items].map(item => item.workId))
    expect(ids.size).toBe(120)
    // 默认按 updatedAt 倒序：第一页是最新的 100 条。
    expect(first.items[0].title).toBe('工作任务 119')
    expect(second.items.at(-1)?.title).toBe('工作任务 000')
  })

  it('finds a Work that lives beyond the first page', async () => {
    const { service } = setup()
    await seed(service, 120)

    const found = await service.listPage({ query: '工作任务 007' })
    expect(found.total).toBe(1)
    expect(found.items[0].title).toBe('工作任务 007')
  })

  it('searches authorized project Work title/ID across 120+ rows without leaking same-name or unregistered links', async () => {
    const { service } = setup(async ({projectId,action}) => action !== 'read' || projectId !== 'denied')
    await seed(service, 120)
    const all = [...(await service.listPage({limit:100})).items]
    const first = await service.listPage({limit:100})
    all.push(...(await service.listPage({limit:100,cursor:first.nextCursor})).items)
    const old = all.find(item=>item.title==='工作任务 007')!
    for (const work of all) await service.linkProject({ workId: work.workId, projectId:'A', relationType:'primary', isPrimary:true, expectedWorkRevision:work.revision })
    const collision = await service.create({ idempotencyKey:'collision-work-22222', title:old.title, goal:'different project' })
    await service.linkProject({workId:collision.work.workId,projectId:'B',relationType:'primary',isPrimary:true,expectedWorkRevision:collision.work.revision})
    const hidden = await service.create({ idempotencyKey:'hidden-work-22222', title:old.title, goal:'protected link' })
    const linked = await service.linkProject({workId:hidden.work.workId,projectId:'A',relationType:'primary',isPrimary:true,expectedWorkRevision:hidden.work.revision})
    await service.linkProject({workId:hidden.work.workId,projectId:'denied',relationType:'context',isPrimary:false,expectedWorkRevision:linked.revision})
    const results = await service.listPage({projectId:'A',query:'工作任务 007',queryMode:'title-id',limit:20})
    expect(results.total).toBe(1); expect(results.items.map(item=>item.workId)).toEqual([old.workId])
    expect((await service.listPage({projectId:'A',query:old.workId,queryMode:'title-id'})).items[0]?.workId).toBe(old.workId)
    expect((await service.listPage({projectId:'A',query:'验证服务端分页与过滤',queryMode:'title-id'})).total).toBe(0)
    expect((await service.listPage({projectId:'A',query:'工作任务',queryMode:'title-id',limit:100})).total).toBe(120)
    await expect(service.listPage({projectId:'denied',query:'工作任务 007',queryMode:'title-id'})).rejects.toMatchObject({code:'WORK_PROJECT_ACCESS_DENIED'})
  })

  it('applies status and priority filters across pages', async () => {
    const { service } = setup()
    await seed(service, 30)
    for (const item of (await service.listPage({ limit: 100 })).items.slice(0, 5)) {
      await service.update({ workId: item.workId, expectedRevision: item.revision, priority: 'low' })
    }

    const low = await service.listPage({ priority: 'low' })
    expect(low.total).toBe(5)
    expect(low.items.every(item => item.priority === 'low')).toBe(true)

    const drafts = await service.listPage({ status: 'draft' })
    expect(drafts.total).toBe(30)
    const completed = await service.listPage({ status: 'completed' })
    expect(completed.total).toBe(0)
  })

  it('is stable when a later page is requested after items are updated', async () => {
    const { service } = setup()
    await seed(service, 12)
    const first = await service.listPage({ limit: 5 })
    const cursor = first.nextCursor!
    const oldest = (await service.listPage({ limit: 100 })).items.at(-1)!

    // 翻页期间更新一条已经落在第一页末尾之后的记录：它只会从原位置消失，不会重复出现。
    await service.update({ workId: oldest.workId, expectedRevision: oldest.revision, title: '被挪到最前' })

    const second = await service.listPage({ limit: 100, cursor })
    const firstIds = new Set(first.items.map(item => item.workId))
    expect(second.items.some(item => firstIds.has(item.workId))).toBe(false)
  })

  it('rejects a malformed cursor instead of silently restarting from the top', async () => {
    const { service } = setup()
    await seed(service, 3)
    await expect(service.listPage({ cursor: 'not-a-cursor' })).rejects.toMatchObject({ code: 'WORK_INVALID_CURSOR' })
  })
})
