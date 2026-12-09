import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ProjectFiles } from '../../src/client/modules/ProjectFiles.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

it('shows cleanup diagnostics and a retry entry only for the originating workspace and project', () => {
  const store=new WorkbenchStore({} as WorkbenchRemote)
  const state={...store.getSnapshot(),workspace:{configured:true,workspaceRoot:'C:/workspace',projects:[],pythonExecutable:'python',runtimeRoot:'',message:''},filters:{...store.getSnapshot().filters,projectId:'demo'},pendingFileCleanups:[
    {workspaceRoot:'C:/workspace',projectId:'demo',uploadId:'one',name:'requirements.pdf',error:'cleanup connection lost',cleaning:false},
    {workspaceRoot:'D:/other',projectId:'demo',uploadId:'two',name:'other-workspace.txt',error:'another failure',cleaning:false},
    {workspaceRoot:'C:/workspace',projectId:'other',uploadId:'three',name:'other-project.txt',error:'another failure',cleaning:false},
  ]}
  const html=renderToStaticMarkup(React.createElement(ProjectFiles,{store,state,navigate:()=>{},onAgent:()=>{}}))
  expect(html).toContain('requirements.pdf');expect(html).toContain('cleanup connection lost');expect(html).toContain('重试清理')
  expect(html).toContain('正在读取当前项目资料');expect(html).not.toContain('0 个文件');expect(html).not.toContain('还没有项目资料')
  expect(html).not.toContain('other-workspace.txt');expect(html).not.toContain('other-project.txt');expect(html).not.toContain('临时文件已清理')
})
/**
 * regression: file picker
 * The previous handler read event.target.files lazily inside the setQueue updater
 * while clearing the input in the same tick, so the queue stayed empty. The files
 * must be materialized before the input value is reset.
 */
it('materializes picked files before clearing the file input', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile(new URL('../../src/client/modules/ProjectFiles.tsx', import.meta.url), 'utf8'))
  const handler = source.slice(source.indexOf('type="file"'), source.indexOf('aria-label="刷新资料列表"'))
  const picked = handler.indexOf('const picked = Array.from(event.target.files')
  const cleared = handler.indexOf("event.target.value = ''")
  const queued = handler.indexOf('setQueue(previous => [...previous, ...picked])')
  expect(picked).toBeGreaterThan(-1)
  expect(cleared).toBeGreaterThan(picked)
  expect(queued).toBeGreaterThan(cleared)
  expect(handler.indexOf("event.target.value = ''")).toBeLessThan(handler.indexOf("setQueue(previous => [...previous, ...picked])"))
})