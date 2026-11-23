import React from 'react'
import { AlertTriangle } from 'lucide-react'
import { Hint, type ModuleProps } from '../ui.js'

export function CapabilityCenter(_: ModuleProps) {
  return <section className="twb-card"><div className="twb-section-head"><div><h2>能力目录<Hint text="当前 SuperAgent Capability Catalog 仍由主控模块提供。" /></h2></div></div><div className="twb-alert" role="status"><AlertTriangle size={15} /><span>能力目录视图尚未加载，Workbench 其他页面仍可正常使用。</span></div></section>
}
