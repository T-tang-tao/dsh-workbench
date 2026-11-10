import type { RequirementRow } from '../shared/api.js'
import { requirementCoverage } from './projections.js'

/** 高风险需求零覆盖时要求用户确认风险，但不强制编写人工功能用例。 */
const BLOCKING_RISKS = new Set(['high', 'critical'])

export interface ActivationGate {
  /** true 表示高风险零覆盖，需要工程师显式确认后继续。 */
  blocking: boolean
  message: string
}

/**
 * 启用前的覆盖预检。
 * 判据与审计矩阵一致：需求覆盖 = 它的产品文档条目里至少一条被已评审功能用例锚中
 * （用例锚条目、经条目「来源需求」列归属到需求）。没有归属条目、或归条目全未被锚中的
 * 同样算零覆盖——门禁的 requirement 行就是这么判的。
 * 返回 null 表示有覆盖，无需提示。
 */
export function activationCoverageGate(requirement: RequirementRow): ActivationGate | null {
  if (requirementCoverage(requirement).linked) return null
  if (BLOCKING_RISKS.has(requirement.risk)) return {
    blocking: true,
    message: '该需求还没有被已评审用例锚中的产品文档条目：启用后它会进入覆盖率分母。高风险需求尚无已评审用例锚中其条目，请确认风险；功能用例是可选的。',
  }
  return {
    blocking: false,
    message: '该需求还没有被已评审用例锚中的产品文档条目：启用后覆盖率为 0；功能用例是可选的。',
  }
}
