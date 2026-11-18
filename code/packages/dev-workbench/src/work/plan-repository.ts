import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { planAggregateSchema, planDomain } from './model.ts'
import type { PlanAggregate } from './model.ts'

export interface PlanRepositoryPort {
  get(planId: string): PlanAggregate | undefined
  all(): PlanAggregate[]
  put(aggregate: PlanAggregate): Promise<unknown>
  update(planId: string, updater: (current: PlanAggregate) => PlanAggregate): Promise<PlanAggregate>
}

/** One aggregate row keeps Plan, Steps and Decisions under a single storage CAS boundary. */
export class PlanRepository implements PlanRepositoryPort {
  constructor(private readonly domain: Domain<typeof planDomain>) {}

  private get table(): KvTable<string, PlanAggregate> {
    return this.domain.table('planAggregates')
  }

  get(planId: string): PlanAggregate | undefined {
    const value = this.table.get(planId)
    return value ? planAggregateSchema.parse(value) : undefined
  }

  all(): PlanAggregate[] {
    return [...this.table.entries()].map(([, value]) => planAggregateSchema.parse(value))
  }

  put(aggregate: PlanAggregate): Promise<unknown> {
    const value = planAggregateSchema.parse(aggregate)
    return this.table.put(value.plan.planId, value)
  }

  update(planId: string, updater: (current: PlanAggregate) => PlanAggregate): Promise<PlanAggregate> {
    return this.table.update(planId, current => planAggregateSchema.parse(updater(planAggregateSchema.parse(current))))
  }
}
