import type {} from '@deepseek-ai/dsh-typert-protocol'
import type { EnvironmentHealth } from './environments.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'dev-workbench/runtime': { message: string }
    'dev-workbench/task-not-found': { taskId: string }
    'dev-workbench/environment-blocked': { health: EnvironmentHealth }
  }
}
