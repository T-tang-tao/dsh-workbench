import React from 'react'
import { AlertTriangle } from 'lucide-react'
import { Hint, type ModuleProps } from '../ui.js'

export function CapabilityCenter(_: ModuleProps) {
  return <section className="twb-card"><div className="twb-section-head"><div><h2>能力目录<Hint text="当前能力目录仍由主控模块提供。" /></h2></div></div><div className="twb-alert" role="status"><AlertTriangle size={15} /><span>能力目录视图正在接入；当前可用能力请在 SuperAgent 看板查看，工作台其他页面不受影响。</span></div></section>
}
