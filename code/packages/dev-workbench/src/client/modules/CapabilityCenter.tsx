import React from 'react'
import { AlertTriangle } from 'lucide-react'
import type { ModuleProps } from '../ui.js'

export function CapabilityCenter(_: ModuleProps) {
  return <section className="twb-card"><div className="twb-section-head"><div><span className="twb-eyebrow">Agent 中心</span><h2>能力目录</h2><p className="twb-muted">能力目录页面已建立；当前 SuperAgent Capability Catalog 仍由主控模块提供。</p></div></div><div className="twb-alert" role="status"><AlertTriangle size={15} /><span>能力目录视图尚未加载，Workbench 其他页面仍可正常使用。</span></div></section>
}
