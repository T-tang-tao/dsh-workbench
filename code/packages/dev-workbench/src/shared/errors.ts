import type {} from '@deepseek-ai/dsh-typert-protocol'
import type { EnvironmentHealth } from './environments.ts'
import type { RuntimeStatus } from './runtime.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'dev-workbench/runtime': { message: string }
    'dev-workbench/runtime-not-ready': { code: 'RUNTIME_NOT_READY'; message: string; runtime: RuntimeStatus }
    'dev-workbench/runtime-installing': { code: 'RUNTIME_NOT_READY' | 'RUNTIME_INSTALLING'; message: string; runtime: RuntimeStatus }
    'dev-workbench/runtime-failed': { code: 'RUNTIME_INSTALL_FAILED'; message: string; runtime: RuntimeStatus }
    'dev-workbench/task-not-found': { taskId: string }
    'dev-workbench/environment-blocked': { health: EnvironmentHealth }
  }
}
