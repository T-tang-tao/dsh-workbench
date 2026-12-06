import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { RuntimeStatus } from '../../shared/runtime.ts'

export interface StoredRuntimeState extends RuntimeStatus {
  schemaVersion: 1
}

export async function readRuntimeState(path: string): Promise<StoredRuntimeState | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as StoredRuntimeState
    return parsed?.schemaVersion === 1 ? parsed : undefined
  } catch {
    return undefined
  }
}

/** 原子替换状态文件：崩溃时保留上一份可用状态，不产生半写入。 */
export async function writeRuntimeState(path: string, status: RuntimeStatus): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`
  const stored: StoredRuntimeState = { schemaVersion: 1, ...status }
  await writeFile(temporary, `${JSON.stringify(stored, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
}

export function runtimeStateDirectory(stateFile: string): string {
  return dirname(stateFile)
}
