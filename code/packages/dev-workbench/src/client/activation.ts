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
 * 判据与审计矩阵一致：requirement.caseIds 来自 matrix.case_ids（用例的 requirement_ids），
 * 只关联了验收标准、没有用例引用需求的同样算零覆盖——门禁的 requirement 行就是这么判的。
 * 返回 null 表示有覆盖，无需提示。
 */
export function activationCoverageGate(requirement: RequirementRow): ActivationGate | null {
  if (requirementCoverage(requirement).linked) return null
  if (BLOCKING_RISKS.has(requirement.risk)) return {
    blocking: true,
    message: '该需求没有任何关联用例：启用后它会进入覆盖率分母。高风险需求尚无关联功能用例，请确认风险；功能用例是可选的。',
  }
  return {
    blocking: false,
    message: '该需求没有任何关联用例：启用后覆盖率为 0；功能用例是可选的。',
  }
}
