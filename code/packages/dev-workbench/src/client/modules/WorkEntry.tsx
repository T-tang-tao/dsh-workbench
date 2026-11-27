import React, { useEffect, useState } from 'react'
import { Home } from './Home.js'
import { ProjectWork } from './ProjectWork.js'
import type { ModuleProps } from '../ui.js'

/**
 * 工作入口只保留一个正式 Work 创建器。
 * 项目为可选上下文；选中项目后，下方辅助区读取该项目的 Ticket 与执行记录。
 */
export function WorkEntry(props: ModuleProps) {
  const [projectId, setProjectId] = useState(props.state.filters.projectId || '')

  // 外部页面切换当前项目时，同步工作入口与项目辅助区；本页选择则由两块区域共享。
  useEffect(() => {
    setProjectId(props.state.filters.projectId || '')
  }, [props.state.filters.projectId])

  return <>
    <Home {...props} projectId={projectId} onProjectChange={setProjectId} />
    {projectId
      ? <ProjectWork {...props} projectId={projectId} />
      : <section className="twb-card"><p className="twb-muted">项目是可选上下文。关联项目后，这里会显示该项目的 SuperAgent 任务单和执行记录；未关联项目也可以直接创建 Work。</p></section>}
  </>
}
