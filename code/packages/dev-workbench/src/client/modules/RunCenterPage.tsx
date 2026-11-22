import React from 'react'
import { AlertTriangle } from 'lucide-react'
import type { ModuleProps } from '../ui.js'

export function RunCenterPage(_: ModuleProps) {
  return <section className="twb-card"><div className="twb-section-head"><div><span className="twb-eyebrow">运行中心</span><h2>执行记录与诊断</h2><p className="twb-muted">运行中心页面已建立；按项目查看 RunCenter、日志、诊断和恢复操作。</p></div></div><div className="twb-alert" role="status"><AlertTriangle size={15} /><span>RunCenter 页面视图正在接入，现有 SuperAgent 看板运行中心仍可使用。</span></div></section>
}
