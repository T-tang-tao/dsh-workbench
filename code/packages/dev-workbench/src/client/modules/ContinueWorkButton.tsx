import React, { useContext, useEffect, useRef, useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import type { WorkCreateRequest } from '../../work/model.js'
import { errorText, value, type WorkbenchRemote } from '../api.js'
import type { SectionId } from '../navigation.js'
import { scenarioHandoffEntry, scenarioHandoffTargets, type ScenarioSourceAssetType } from '../../scenarios/asset-handoff.js'
import { ScenarioCompositionContext } from '../../scenarios/client/useScenarioComposition.js'

type SourceType = ScenarioSourceAssetType

function stableIdempotencyKey(value: string): string {
  let left = 2166136261
  let right = 2246822519
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    left = Math.imul(left ^ code, 16777619)
    right = Math.imul(right ^ code, 3266489917)
  }
  return `continue-work:${(left >>> 0).toString(36)}${(right >>> 0).toString(36)}`
}

export function ContinueWorkButton({ api, projectId, sourceType, sourceId, sourceRevision, title, description, goal, navigate, notify, onCreated, workspaceRoot }: {
  api: WorkbenchRemote
  projectId: string
  workspaceRoot?: string
  sourceType: SourceType
  sourceId: string
  sourceRevision?: string
  title: string
  description: string
  goal: string
  navigate: (section: SectionId) => void
  notify: (message: string) => void
  onCreated?: (workId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [target, setTarget] = useState('')
  const composition = useContext(ScenarioCompositionContext)
  const enabled = composition?.workspaceRoot === workspaceRoot && composition?.projectId === projectId ? composition.enabled : []
  const targets = scenarioHandoffTargets(sourceType, enabled)
  const selectedTarget = targets.find(item => item?.id === target)
  const pending = useRef(false)
  const generation = useRef(0)
  useEffect(() => {
    generation.current += 1
    pending.current = false
    setBusy(false)
    setTarget('')
    setError('')
    return () => { generation.current += 1 }
  }, [api, workspaceRoot, projectId, sourceType, sourceId, sourceRevision])
  const create = async () => {
    if (pending.current || !projectId || !sourceId || (target && !selectedTarget)) return
    const requestGeneration = generation.current
    pending.current = true
    setBusy(true)
    setError('')
    const origin: WorkCreateRequest['origin'] = {
      kind: 'project_asset',
      entry: scenarioHandoffEntry(sourceType, selectedTarget?.id),
      sourceType,
      sourceId,
      sourceRef: { projectId, assetType: sourceType, assetId: sourceId },
      ...(sourceRevision ? { sourceRevision } : {}),
    }
    try {
      const result = await value(api.createWork({
        idempotencyKey: stableIdempotencyKey(`${projectId}:${sourceType}:${sourceId}:${sourceRevision || 'unversioned'}${selectedTarget ? ':scenario:' + selectedTarget.id : ''}`),
        title: ((selectedTarget ? selectedTarget.label + '：' : '') + title.trim()).slice(0, 200) || `继续处理${sourceType}`,
        goal: goal.trim().slice(0, 5000) || `基于来源资产 ${sourceId} 继续推进工作`,
        description: description.slice(0, 10000),
        origin,
      }))
      if (requestGeneration !== generation.current) return
      notify(`已从来源资产创建 Work：${result.work.workId}`)
      onCreated?.(result.work.workId)
      navigate('work-center')
    } catch (cause) {
      if (requestGeneration !== generation.current) return
      const message = errorText(cause)
      setError(message)
      notify(`续接工作任务失败：${message}`)
    } finally {
      if (requestGeneration === generation.current) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  return <span className="twb-inline-actions">{!!targets.length && <select aria-label="续接目标场景" title="选择下一业务场景，不会自动执行" value={selectedTarget?.id ?? ''} disabled={busy} onChange={event => { setTarget(event.target.value); setError('') }}><option value="">通用工作</option>{targets.map(item => item && <option key={item.id} value={item.id}>{item.label}</option>)}</select>}<button type="button" disabled={busy || !projectId || !sourceId || !!(target && !selectedTarget)} title={!projectId ? '需要先选择项目' : undefined} onClick={() => { void create() }}>{busy ? '正在创建…' : <><Plus size={14} />续接到工作任务<ArrowRight size={13} /></>}</button>{target && !selectedTarget && <button type="button" onClick={() => setTarget('')}>目标场景暂不可用，改用通用工作</button>}{error && <span className="twb-tone-amber" role="status">{error}</span>}</span>
}
