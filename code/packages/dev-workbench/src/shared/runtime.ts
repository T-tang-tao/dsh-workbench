/** Workbench 管理的 Python Runtime 对外状态；不包含宿主机内部路径以外的实现细节。 */
export type RuntimeState = 'checking' | 'installing' | 'ready' | 'failed'
export type RuntimePhase = 'check' | 'download' | 'verify' | 'extract' | 'venv' | 'dependencies' | 'health' | 'idle'

export interface RuntimeStatus {
  state: RuntimeState
  phase: RuntimePhase
  /** 0-100；无法获得总大小时缺省。 */
  progress?: number
  /** 插件期望的 Runtime 版本（依赖锁定与安装目录的版本标识）。 */
  version: string
  pythonVersion?: string
  platform: string
  arch: string
  executable?: string
  installedAt?: string
  lastCheckedAt?: string
  error?: string
  errorCode?: string
  /** 旧环境仍可用但升级失败时存在。 */
  warning?: string
  retryable: boolean
  logPath?: string
  /** 最近若干行安装日志，供页面自助诊断；完整日志在 logPath。 */
  diagnostics: string[]
  /** false 表示使用用户显式配置的解释器，而不是 Workbench 管理的 Runtime。 */
  managed: boolean
}
