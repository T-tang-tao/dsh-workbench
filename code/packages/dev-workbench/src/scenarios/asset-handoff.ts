import { scenarioRegistry } from './builtins.js'

/** Existing Work source types. These suggestions do not authorize asset reads or execution. */
export type ScenarioSourceAssetType = 'requirement' | 'proposal' | 'defect' | 'test_report'
const targets: Readonly<Record<ScenarioSourceAssetType, readonly string[]>> = {
  requirement: ['requirements', 'ui-design', 'development', 'testing'],
  proposal: ['development', 'review', 'testing', 'release'],
  defect: ['development', 'testing', 'review'],
  test_report: ['testing', 'development', 'review', 'release'],
}

export function scenarioHandoffTargets(assetType: string, enabled?: readonly string[]) {
  if (!Object.hasOwn(targets, assetType)) return []
  return targets[assetType as ScenarioSourceAssetType]
    .map(id => scenarioRegistry.get(id))
    .filter(scenario => scenario !== undefined && (!enabled || enabled.includes(scenario.id)))
}

/** Legacy origins use sourceType as entry. Targeted handoffs are opt-in and remain project_asset origins. */
export function scenarioHandoffEntry(assetType: ScenarioSourceAssetType, targetId?: string): string {
  if (!targetId) return assetType
  if (!scenarioHandoffTargets(assetType).some(scenario => scenario?.id === targetId)) throw new Error('来源资产不支持该目标场景。')
  return 'scenario:' + targetId
}

export function resolveScenarioHandoffTarget(assetType: string, entry?: string): string | undefined {
  if (!entry?.startsWith('scenario:')) return undefined
  const id = entry.slice('scenario:'.length)
  return scenarioHandoffTargets(assetType).some(scenario => scenario?.id === id) ? id : undefined
}
