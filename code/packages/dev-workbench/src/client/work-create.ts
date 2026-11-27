import type { WorkCreateRequest, WorkCreateResult, WorkPriority } from '../shared/api.js'
import { value, type WorkbenchRemote } from './api.js'

export interface WorkCenterCreatePayload {
  title: string
  goal: string
  description?: string
  priority: WorkPriority
}

function normalizePayload(payload: WorkCenterCreatePayload): WorkCenterCreatePayload {
  const description = payload.description?.trim()
  return {
    title: payload.title.trim(),
    goal: payload.goal.trim(),
    ...(description ? { description } : {}),
    priority: payload.priority,
  }
}

function generateIdempotencyKey(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return `work-center:${random || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}

/** Keeps the identity of the current WorkCenter creation intent in memory only. */
export class WorkCreateRequestIdentity {
  private current?: { fingerprint: string; key: string }

  constructor(private readonly createKey: () => string = generateIdempotencyKey) {}

  keyFor(payload: WorkCenterCreatePayload): string {
    const fingerprint = JSON.stringify(normalizePayload(payload))
    if (!this.current || this.current.fingerprint !== fingerprint) {
      this.current = { fingerprint, key: this.createKey() }
    }
    return this.current.key
  }

  /** Call only after the server returns a confirmed successful create response. */
  reset(): void {
    this.current = undefined
  }
}

/** Shared async submit path used by WorkCenter and its request-path regression tests. */
export async function submitWorkCenterCreate(
  api: Pick<WorkbenchRemote, 'createWork'>,
  identity: WorkCreateRequestIdentity,
  payload: WorkCenterCreatePayload,
): Promise<WorkCreateResult> {
  const normalized = normalizePayload(payload)
  const request: WorkCreateRequest = {
    ...normalized,
    idempotencyKey: identity.keyFor(normalized),
  }
  return value(api.createWork(request))
}
