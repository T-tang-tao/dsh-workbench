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
  const active = useRef<{ key: string; pending: boolean; sequence: number } | undefined>(undefined)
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
    request.sequence++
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
    const request = { key: scopeKey, pending: false, sequence: 0 }
    active.current = request
    setStored(undefined)
    return () => { if (active.current === request) active.current = undefined }
  }, [api, scopeKey])
  useEffect(() => { void run('loading') }, [run])

  // Keep the current page mounted while checking for changes from another client.
  useEffect(() => {
    if (!available || typeof window === 'undefined') return
    const refresh = async () => {
      const request = active.current
      if (!request || request.key !== scopeKey || request.pending) return
      const sequence = ++request.sequence
      const current = () => request === active.current && sequence === request.sequence
      try {
        const view = await read()
        if (current()) setStored({ key: scopeKey, snapshot: { view, phase: 'idle' } })
      } catch (error) {
        if (current()) setStored(previous => ({ key: scopeKey, snapshot: {
          view: previous?.key === scopeKey ? previous.snapshot.view : undefined, phase: 'idle', error: errorText(error),
        } }))
      }
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [available, read, scopeKey])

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
