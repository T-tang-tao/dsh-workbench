import React from 'react'
import { AlertTriangle } from 'lucide-react'
import { Hint, type ModuleProps } from '../ui.js'

export function RunCenterPage(_: ModuleProps) {
  return <section className="twb-card"><div className="twb-section-head"><div><h2>执行记录与诊断<Hint text="按项目查看 RunCenter、日志、诊断和恢复操作。" /></h2></div></div><div className="twb-alert" role="status"><AlertTriangle size={15} /><span>RunCenter 页面视图正在接入，现有 SuperAgent 看板运行中心仍可使用。</span></div></section>
}
