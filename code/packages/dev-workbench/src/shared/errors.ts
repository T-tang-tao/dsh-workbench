import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'dev-workbench/runtime': { message: string }
    'dev-workbench/task-not-found': { taskId: string }
  }
}
