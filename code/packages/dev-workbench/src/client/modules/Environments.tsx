import React from 'react'
import type { ModuleProps } from '../ui.js'
import { EnvironmentHealthPanel } from './EnvironmentHealth.js'
import { EnvironmentManager } from './EnvironmentManager.js'

/** 测试域「环境管理」独立页面：健康监控 + 环境编辑 + 参数/账号表格。 */
export function Environments(props: ModuleProps) {
  return <div className="twb-module"><EnvironmentHealthPanel {...props} /><EnvironmentManager {...props} embedded /></div>
}
