import { createHash } from 'node:crypto'
import type { TestAssetRequest, WorkControlPort } from '../../shared/ports.ts'
import type { PlanStep } from '../shared/api.ts'
import { stepReviewTarget, TEST_DEVELOPMENT_AGENT } from './agents.ts'
import type { SessionRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

export const TEST_ASSET_TOOL = 'dsh_superagent_test_asset'

export function isTestDevelopmentStep(ticket: TicketRecord, step?: PlanStep): boolean {
  return ticket.kind === 'automation' && ticket.stage === 'development' && step?.stage === 'development'
    && step.role !== 'review' && step.agentId === TEST_DEVELOPMENT_AGENT.agentId
    && Boolean(ticket.scenarioComposition?.steps.some(scope =>
      scope.stepId === step.id && scope.agentId === TEST_DEVELOPMENT_AGENT.agentId
      && scope.preset === TEST_DEVELOPMENT_AGENT.preset && scope.scenarioIds.includes('testing')))
}

export type TestAssetToolRequest = TestAssetRequest | { action: 'review' }
type AssetWrite = NonNullable<SessionRecord['testAssetReviewFiles']>[number]
type SavedAsset = Pick<AssetWrite, 'kind' | 'path'> & { revision: string }

export interface TestAssetReviewScope {
  stepIds: string[]
  requiresCommit: boolean
}

export function testAssetReviewScope(ticket: TicketRecord, reviewStep?: PlanStep): TestAssetReviewScope | undefined {
  if (reviewStep?.role !== 'review' || reviewStep.stage !== 'development' || stepReviewTarget(reviewStep) !== 'code') return undefined
  const index = ticket.plan.findIndex(step => step.id === reviewStep.id)
  if (index < 0) return undefined
  const inputs = ticket.plan.slice(0, index).filter(step => step.stage === 'development' && step.role !== 'review')
  const tests = inputs.filter(step => isTestDevelopmentStep(ticket, step))
  if (tests.length === 0) return undefined
  return { stepIds: tests.map(step => step.id), requiresCommit: tests.length !== inputs.length }
}

export function testAssetReviewFiles(store: Store, ticket: TicketRecord, scope: TestAssetReviewScope): SavedAsset[] {
  const assignments = store.assignments(ticket.ticketId).filter(item => item.stepId && scope.stepIds.includes(item.stepId))
  const assignmentSteps = new Map(assignments.map(item => [item.assignmentId, item.stepId!]))
  const covered = new Set<string>()
  const latest = new Map<string, AssetWrite>()
  for (const session of store.sessions(ticket.ticketId)) {
    const stepId = assignmentSteps.get(session.assignmentId)
    if (!stepId || session.agentId !== TEST_DEVELOPMENT_AGENT.agentId || session.preset !== TEST_DEVELOPMENT_AGENT.preset) continue
    for (const asset of session.testAssetReviewFiles ?? []) {
      covered.add(stepId)
      latest.set(asset.kind + ':' + asset.path, asset)
    }
  }
  if (scope.stepIds.some(id => !covered.has(id))) throw new Error('缺少经 Host 保存的测试资产审核版本')
  return [...latest.keys()].sort().map(key => {
    const { kind, path, revision } = latest.get(key)!
    if (!revision) throw new Error('测试资产写入未确认，请重新保存后审核')
    return { kind, path, revision }
  })
}

export async function testAssetReviewManifest(
  store: Store,
  ticket: TicketRecord,
  reviewStepId: string,
  scope: TestAssetReviewScope,
  port?: WorkControlPort,
): Promise<{ files: SavedAsset[]; artifactRevision: string; requiresCommit: boolean }> {
  const composition = ticket.scenarioComposition
  if (!port?.testAsset || !composition) throw new Error('测试资产服务未加载')
  const files = testAssetReviewFiles(store, ticket, scope)
  for (const { kind, path, revision } of files) {
    const current = await port.testAsset(ticket.projectId, composition.workspaceIdentity, { kind, path, action: 'read' })
    if (current.revision !== revision) throw new Error('测试资产修订已经变化，请重新提交测试开发成果')
  }
  const artifactRevision = createHash('sha256').update(JSON.stringify({
    ticketId: ticket.ticketId, plan: composition.planFingerprint, reviewStepId, files,
  })).digest('hex')
  return { files, artifactRevision, requiresCommit: scope.requiresCommit }
}
