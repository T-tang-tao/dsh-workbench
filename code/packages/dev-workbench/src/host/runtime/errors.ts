import type { RuntimeStatus } from '../../shared/runtime.ts'

/** Runtime 尚未就绪：所有 Python 相关 API 必须返回该错误，而不是 ENOENT。 */
export class RuntimeNotReadyError extends Error {
  readonly code = 'RUNTIME_NOT_READY'

  constructor(readonly status: RuntimeStatus) {
    super(status.state === 'failed'
      ? `Workbench Python Runtime 准备失败：${status.error || '未知错误'}。可在 Runtime 状态面板重试。`
      : 'Workbench Python Runtime 正在准备，请稍后再试。')
    this.name = 'RuntimeNotReadyError'
  }
}

/** Runtime 安装失败；错误码用于前端区分下载、校验、依赖与健康检查失败。 */
export class RuntimeInstallError extends Error {
  constructor(readonly code: string, message: string, readonly detail?: Record<string, unknown>) {
    super(message)
    this.name = 'RuntimeInstallError'
  }
}
