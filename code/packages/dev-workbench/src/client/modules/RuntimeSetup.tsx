import React, { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import type { RuntimeStatus } from '../../shared/api.js'

/** 新增 Runtime 界面的中英文文案；跟随宿主页面 lang，未声明时保持中文。 */
export function runtimeCopy(): typeof zh {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang
  return /^en/i.test(lang) ? en : zh
}

const zh = {
  title: '正在准备 Python Runtime',
  titleFailed: 'Python Runtime 准备失败',
  titleReady: 'Python Runtime 已就绪',
  preparing: '首次使用会自动下载并校验独立 Python，不会修改系统 Python，也不会向系统环境安装依赖。',
  phase: { check: '检查本地环境', download: '下载 Python', verify: '校验安装包', extract: '解压文件', venv: '创建隔离环境', dependencies: '安装测试依赖', health: '运行健康检查', idle: '等待中' } as Record<string, string>,
  failed: '准备过程已停止，不会自动重试。请查看诊断信息后手动重试。',
  retry: '重试准备',
  retrying: '正在重试…',
  diagnostics: '诊断信息',
  logs: '完整日志',
  version: 'Runtime 版本',
  python: 'Python',
  managed: '由 Workbench 管理',
  override: '使用自定义解释器',
  ready: 'Runtime 已就绪，可以开始使用工作台。',
  unknown: '未知错误',
}

const en: typeof zh = {
  title: 'Preparing the Python runtime',
  titleFailed: 'Python runtime setup failed',
  titleReady: 'Python runtime is ready',
  preparing: 'The workbench downloads and verifies an isolated Python runtime on first use. It never changes your system Python or installs packages into it.',
  phase: { check: 'Checking local environment', download: 'Downloading Python', verify: 'Verifying archive', extract: 'Extracting files', venv: 'Creating isolated environment', dependencies: 'Installing test dependencies', health: 'Running health check', idle: 'Waiting' },
  failed: 'Setup stopped and will not retry automatically. Review the diagnostics, then retry manually.',
  retry: 'Retry setup',
  retrying: 'Retrying…',
  diagnostics: 'Diagnostics',
  logs: 'Full log',
  version: 'Runtime version',
  python: 'Python',
  managed: 'Managed by Workbench',
  override: 'Custom interpreter',
  ready: 'The runtime is ready. You can start using the workbench.',
  unknown: 'Unknown error',
}

/** 首次启动与设置页共用的 Runtime 状态面板：进度、失败原因、重试与自助诊断。 */
export function RuntimeSetup({ status, onRetry, compact = false }: {
  status?: RuntimeStatus
  onRetry?: () => void | Promise<void>
  compact?: boolean
}) {
  const copy = runtimeCopy()
  const [retrying, setRetrying] = useState(false)
  useEffect(() => { setRetrying(false) }, [status?.state, status?.phase, status?.error])
  const state = status?.state ?? 'checking'
  const failed = state === 'failed'
  const ready = state === 'ready'
  const title = failed ? copy.titleFailed : ready ? copy.titleReady : copy.title
  const phase = status ? copy.phase[status.phase] || status.phase : copy.phase.check
  const progress = status?.state === 'installing' && typeof status.progress === 'number' ? Math.max(0, Math.min(100, status.progress)) : undefined
  const retry = async (): Promise<void> => {
    if (!onRetry || retrying) return
    setRetrying(true)
    try { await onRetry() } finally { setRetrying(false) }
  }
  return <section className={`twb-card twb-runtime-setup${compact ? ' twb-runtime-compact' : ''}`} role="status" aria-live="polite" data-runtime-state={state} data-runtime-phase={status?.phase}>
    <div className="twb-section-head"><div><h2>{failed ? <AlertTriangle size={18} /> : ready ? <CheckCircle2 size={18} /> : <Loader2 size={18} className="twb-spin" />}{title}</h2><p className="twb-muted">{failed ? copy.failed : ready ? copy.ready : `${copy.preparing} ${phase}…`}</p></div></div>
    <div className="twb-card-body">
      {progress !== undefined && <div className="twb-runtime-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
      <div className="twb-runtime-meta">
        {status?.version && <span>{copy.version}：<code>{status.version}</code></span>}
        {status?.pythonVersion && <span>{copy.python}：<code>{status.pythonVersion}</code></span>}
        {status && <span>{status.managed ? copy.managed : copy.override}</span>}
        {status?.phase && status.state !== 'ready' && <span>{phase}</span>}
      </div>
      {failed && <p className="twb-settings-feedback twb-error" role="alert">{status?.errorCode ? `[${status.errorCode}] ` : ''}{status?.error || copy.unknown}</p>}
      {!!status?.diagnostics.length && <details className="twb-identity"><summary>{copy.diagnostics}</summary><ol className="twb-runtime-diagnostics">{status.diagnostics.slice(-12).map((line, index) => <li key={`${index}:${line}`}><code>{line}</code></li>)}</ol>{status.logPath && <p className="twb-muted">{copy.logs}：<code>{status.logPath}</code></p>}</details>}
      {(failed || (!ready && status?.retryable)) && <div className="twb-inline-actions"><button className="twb-primary" disabled={retrying} onClick={() => { void retry() }}><RefreshCw size={14} className={retrying ? 'twb-spin' : ''} />{retrying ? copy.retrying : copy.retry}</button></div>}
    </div>
  </section>
}
