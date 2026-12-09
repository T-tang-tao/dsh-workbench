import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errorText, value, type WorkbenchRemote } from '../../client/api.js'
import type { ScenarioCompositionView } from '../composition.js'
import { compositionWrite } from './composition-state.js'

type Scope = 'workspace' | 'project'

export const ScenarioCompositionContext = createContext<{
  workspaceRoot: string
  projectId: string
  enabled: readonly string[]
} | undefined>(undefined)
interface Snapshot {
  view?: ScenarioCompositionView
  error?: string
  phase: 'idle' | 'loading' | 'saving'
}

const idle: Snapshot = { phase: 'idle' }

export function useScenarioComposition(api: WorkbenchRemote, workspaceRoot: string, projectId: string, available: boolean) {
  const scopeKey = JSON.stringify([workspaceRoot, projectId, available])
  const active = useRef<{ key: string; pending: boolean } | undefined>(undefined)
  const [stored, setStored] = useState<{ key: string; snapshot: Snapshot }>()
  const snapshot = stored?.key === scopeKey ? stored.snapshot : idle
  const read = useCallback(async (): Promise<ScenarioCompositionView> => {
    if (!api.getScenarioComposition) throw new Error('当前 Host 未提供场景组合读取接口。')
    const view = await value(api.getScenarioComposition({ workspaceRoot, ...(projectId ? { projectId } : {}) }))
    if (view.projectId !== projectId) throw new Error('Host 返回了其他项目的场景组合。')
    return view
  }, [api, workspaceRoot, projectId])

  const run = useCallback(async (
    phase: 'loading' | 'saving',
    write?: () => Promise<unknown>,
  ): Promise<boolean> => {
    const request = active.current
    if (!available || !request || request.key !== scopeKey || request.pending) return false
    request.pending = true
    const publish = (update: (previous: Snapshot) => Snapshot) => {
      if (active.current !== request) return
      setStored(previous => ({ key: scopeKey, snapshot: update(previous?.key === scopeKey ? previous.snapshot : idle) }))
    }
    publish(previous => ({ view: previous.view, phase }))
    try {
      if (write) await write()
      const view = await read()
      publish(() => ({ view, phase: 'idle' }))
      return active.current === request
    } catch (error) {
      publish(previous => ({ view: previous.view, error: errorText(error), phase: 'idle' }))
      return false
    } finally {
      request.pending = false
    }
  }, [available, read, scopeKey])

  useLayoutEffect(() => {
    const request = { key: scopeKey, pending: false }
    active.current = request
    setStored(undefined)
    return () => { if (active.current === request) active.current = undefined }
  }, [api, scopeKey])
  useEffect(() => { void run('loading') }, [run])

  return {
    ...snapshot,
    available,
    reload: () => run('loading'),
    save: (scope: Scope, requestedIds: readonly string[] | null) => {
      const view = snapshot.view
      if (!view || snapshot.error || snapshot.phase !== 'idle') return Promise.resolve(false)
      return run('saving', () => {
        if (!api.saveScenarioComposition) throw new Error('当前 Host 未提供场景组合保存接口。')
        return value(api.saveScenarioComposition(compositionWrite(workspaceRoot, projectId, view, scope, requestedIds)))
      })
    },
  }
}

export type ScenarioCompositionResource = ReturnType<typeof useScenarioComposition>
