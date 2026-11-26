import type { EnvironmentHealth, EnvironmentOverride } from '../shared/environments.ts'

/** 人工放行是否有效：原因至少 5 字、revision 与本次检测一致、检测结果未作废。 */
export function overrideValid(override: EnvironmentOverride | undefined, health: EnvironmentHealth): boolean {
  if (!override || health.stale) return false
  const reason = typeof override.reason === 'string' ? override.reason.trim() : ''
  if (reason.length < 5) return false
  return Boolean(override.envRevision) && override.envRevision === health.envRevision
}

/** 生成面向用户的阻断说明，列出必需项失败原因与配置错误。 */
export function blockedMessage(health: EnvironmentHealth): string {
  const failed = health.checks
    .filter(check => check.required && check.status !== 'pass')
    .map(check => `${check.name}（${check.category || check.status}）`)
  const errors = health.configErrors ?? []
  const parts = [...failed, ...errors]
  const prefix = health.stale ? '环境在检测期间被修改，本次结果已作废' : '必需监控项未通过'
  return `${prefix}：${parts.length ? parts.join('；') : '环境检查未通过'}。正式执行已阻断，请排查后重新检测。`
}

/** 把客户端放行信息补齐为可写入运行记录的快照。 */
export function completeOverride(
  override: EnvironmentOverride, health: EnvironmentHealth, actor: string, at = new Date().toISOString(),
): EnvironmentOverride {
  return {
    reason: override.reason.trim(),
    envRevision: health.envRevision,
    at,
    actor: override.actor || actor,
    failed: health.checks
      .filter(check => check.required && check.status !== 'pass')
      .map(check => ({ id: check.id, status: check.status, category: check.category })),
  }
}
