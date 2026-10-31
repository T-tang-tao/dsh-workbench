import type { RequirementRow } from '../shared/api.js'
import { requirementCoverage } from './projections.js'

/** 质量门禁把 high / critical 风险且零覆盖的纳入分母记录视为失败（runtime/workbench/catalog.py 的 high_risk_zero_coverage）。 */
const BLOCKING_RISKS = new Set(['high', 'critical'])

export interface ActivationGate {
  /** true 表示启用后质量门禁必然失败，必须工程师显式确认才能继续。 */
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
    message: '该需求没有任何关联用例：启用后它会进入覆盖率分母，高风险零覆盖会让项目质量门禁直接 FAIL。建议先写功能用例，再评审启用。',
  }
  return {
    blocking: false,
    message: '该需求没有任何关联用例：启用后覆盖率为 0，风险级别不高，不会触发高风险零覆盖门禁。',
  }
}
