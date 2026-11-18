import React, { useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import type { WorkCreateRequest } from '../../work/model.js'
import { errorText, value, type WorkbenchRemote } from '../api.js'
import type { SectionId } from '../navigation.js'

type SourceType = 'requirement' | 'defect' | 'proposal' | 'test_report'

export function ContinueWorkButton({ api, projectId, sourceType, sourceId, sourceRevision, title, description, goal, navigate, notify }: {
  api: WorkbenchRemote
  projectId: string
  sourceType: SourceType
  sourceId: string
  sourceRevision?: string
  title: string
  description: string
  goal: string
  navigate: (section: SectionId) => void
  notify: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const create = async () => {
    if (busy || !projectId || !sourceId) return
    setBusy(true)
    setError('')
    const origin: WorkCreateRequest['origin'] = {
      kind: 'project_asset',
      entry: sourceType,
      sourceType,
      sourceId,
      sourceRef: { projectId, assetType: sourceType, assetId: sourceId },
      ...(sourceRevision ? { sourceRevision } : {}),
    }
    try {
      const result = await value(api.createWork({
        idempotencyKey: `continue-work:${projectId}:${sourceType}:${sourceId}:${globalThis.crypto?.randomUUID?.() || Date.now()}`,
        title: title.trim().slice(0, 200) || `继续处理${sourceType}`,
        goal: goal.trim().slice(0, 5000) || `基于来源资产 ${sourceId} 继续推进工作`,
        description: description.slice(0, 10000),
        origin,
      }))
      notify(`已从来源资产创建 Work：${result.work.workId}`)
      navigate('work-center')
    } catch (cause) {
      const message = errorText(cause)
      setError(message)
      notify(`续接 Work 失败：${message}`)
    } finally {
      setBusy(false)
    }
  }
  return <span className="twb-inline-actions"><button type="button" disabled={busy || !projectId || !sourceId} title={!projectId ? '需要先选择项目' : undefined} onClick={() => { void create() }}>{busy ? '正在创建…' : <><Plus size={14} />续接到 Work<ArrowRight size={13} /></>}</button>{error && <span className="twb-tone-amber" role="status">{error}</span>}</span>
}
