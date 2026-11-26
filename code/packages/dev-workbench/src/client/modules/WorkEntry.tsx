import React from 'react'
import { Home } from './Home.js'
import { ProjectWork } from './ProjectWork.js'
import type { ModuleProps } from '../ui.js'

/**
 * 工作入口：把原「我的工作 · 首页」与原「概览 · 工作入口」融合成一个页面。
 * 首页部分始终可用；项目任务单与 Agent 入口只在已选择项目时出现。
 */
export function WorkEntry(props: ModuleProps) {
  return <>
    <Home {...props} />
    {props.state.filters.projectId
      ? <ProjectWork {...props} />
      : <section className="twb-card"><p className="twb-muted">工作入口按项目组织：先在项目总览选择一个项目，再回到这里发起 Agent 任务。</p><button className="twb-link" onClick={() => props.navigate('projects')}>去项目总览</button></section>}
  </>
}
