import { resolve } from 'node:path'

const taskIdPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/

export function resolveTaskTemp(root, value = process.env.DSH_TASK_ID) {
  const taskId = value || 'dev-workbench'
  if (!taskIdPattern.test(taskId)) {
    throw new Error('DSH_TASK_ID must be 1-64 lowercase ASCII letters, digits, dots, underscores, or hyphens')
  }
  return {
    taskId,
    directory: resolve(root, '../tmp', taskId),
  }
}
