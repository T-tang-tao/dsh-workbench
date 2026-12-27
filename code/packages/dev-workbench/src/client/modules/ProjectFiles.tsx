import { dialogKeys, useDialogFocus } from '../ui.js'
import React, { useEffect, useRef, useState } from 'react'
import { Bot, Download, Eye, FileUp, RefreshCw, Search, Trash2, X } from 'lucide-react'
import type { FileView, ProjectFile } from '../../shared/files.js'
import { errorText, value } from '../api.js'
import { Badge, Hint, Loading, type ModuleProps } from '../ui.js'

const limit = 20 * 1024 * 1024
const fallbackChunk = 2 * 1024 * 1024
const previewLimit = 256 * 1024
const textTypes = /\.(txt|md|csv|json|ya?ml|xml|html?|log|ini|toml|py|js|ts|sql)$/i
const size = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`
function encode(bytes: Uint8Array): string { let result = ''; for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(result) }
function decode(data: string): Uint8Array { return Uint8Array.from(atob(data), char => char.charCodeAt(0)) }

export function ProjectFiles({ store, state, onAgent }: ModuleProps) {
  const projectId = state.filters.projectId
  const workspaceRoot = state.workspace!.workspaceRoot
  const generation = state.contextGeneration
  const [listing, setListing] = useState<FileView>()
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const [queue, setQueue] = useState<{ file: File; name: string }[]>([])
  const [progress, setProgress] = useState<{ file: File; percent: number }>()
  const [preview, setPreview] = useState<{ name: string; content: string }>()
  const [deleting, setDeleting] = useState<ProjectFile>()
  const deleteDialog = useDialogFocus<HTMLDivElement>(!!deleting)
  const [listError, setListError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(true); const cancelled = useRef(false); const request = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const filter = store.viewFilter('files')
  const valid = () => {
    const current = store.getSnapshot()
    return active.current && current.filters.projectId === projectId && current.workspace?.workspaceRoot === workspaceRoot && current.contextGeneration === generation
  }
  const applyView = (view: FileView) => {
    setListing(view)
    setSelected(previous => previous.filter(name => view.files.some(file => file.name === name)))
  }
  const load = async () => {
    const token = ++request.current; setLoading(true); setListError('')
    try { const view = await value(store.api.files(projectId, workspaceRoot)); if (valid() && token === request.current) applyView(view) }
    catch (e) { if (valid() && token === request.current) setListError(errorText(e)) }
    finally { if (valid() && token === request.current) setLoading(false) }
  }
  useEffect(() => { active.current = true; cancelled.current = false; void load(); return () => { active.current = false; cancelled.current = true; request.current++ } }, [projectId, workspaceRoot, generation])
  const upload = async () => {
    if (busy || !queue.length) return
    setError(''); const names = new Set(listing?.files.map(file => file.name))
    for (const item of queue) {
      if (!item.name.trim() || /[\\/]/.test(item.name) || names.has(item.name)) { setError(`文件名“${item.name}”已存在或无效，请先重命名。`); return }
      if (item.file.size > limit) { setError(`“${item.name}”超过单文件 20 MiB 限制。`); return }
      names.add(item.name)
    }
    setBusy(true); cancelled.current = false; let cleanupQueued = false; let latest: FileView | undefined
    try {
      for (const item of queue) {
        if (cancelled.current || !valid()) break
        let uploadId = ''
        try {
          const bytes = new Uint8Array(await item.file.arrayBuffer())
          const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
          if (cancelled.current || !valid()) break
          const session = await value(store.api.beginFileUpload({ projectId, workspaceRoot, name: item.name, size: bytes.length, type: item.file.type, sha256 })); uploadId = session.uploadId
          const chunkBytes = Math.max(1, listing?.maxChunkBytes || fallbackChunk)
          for (let offset = 0; offset < bytes.length && !cancelled.current && valid(); offset += chunkBytes) {
            await value(store.api.uploadFileChunk({ projectId, workspaceRoot, uploadId, offset, data: encode(bytes.subarray(offset, offset + chunkBytes)) }))
            if (valid()) setProgress({ file: item.file, percent: Math.min(100, Math.round((offset + chunkBytes) / bytes.length * 100)) })
          }
          if (!cancelled.current && valid()) {
            latest = await value(store.api.finishFileUpload({ projectId, workspaceRoot, uploadId })); uploadId = ''
            if (valid()) setQueue(previous => previous.filter(row => row !== item))
          }
        } finally {
          if (uploadId) {
            try { await store.cancelFileUpload({ projectId, workspaceRoot, uploadId }, item.name) }
            catch { cleanupQueued = true }
          }
        }
      }
      if (valid()) {
        setQueue([])
        if (latest) applyView(latest); else await load()
        store.notify(cancelled.current ? (cleanupQueued ? '上传已取消，但临时文件清理失败；请在资料页重试清理后再重新上传。' : '上传已取消，未完成的临时文件已清理。') : (cleanupQueued ? '部分文件已保存，另有未完成上传需要重试清理。' : '资料已保存，可选择文件交给 Agent 整理需求。'))
      }
    } catch (e) { if (valid()) { setError(errorText(e)); await load() } }
    finally { if (valid()) { setBusy(false); setProgress(undefined) } }
  }
  const read = async (file: ProjectFile, download: boolean) => {
    setBusy(true); setError(''); const token = ++request.current
    const maxRead = Math.max(1, listing?.maxReadBytes || listing?.maxChunkBytes || fallbackChunk)
    const readBytes = download ? maxRead : Math.min(maxRead, previewLimit)
    try {
      const chunks: Uint8Array[] = []; let offset = 0
      do {
        if (!valid()) return
        const chunk = await value(store.api.readFile({ projectId, workspaceRoot, name: file.name, expectedRevision: file.revision, offset, length: readBytes }))
        chunks.push(decode(chunk.data)); offset = chunk.nextOffset
        if (chunk.eof || !download) break
      } while (valid())
      if (!valid() || token !== request.current) return
      if (download) { const blob = new Blob(chunks as BlobPart[], { type: file.type || 'application/octet-stream' }); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
      else setPreview({ name: file.name, content: new TextDecoder().decode(chunks[0]) + (file.size > offset ? `\n\n（当前仅显示前 ${size(offset)}。）` : '') })
    } catch (e) { if (valid()) setError(errorText(e)) } finally { if (valid()) setBusy(false) }
  }
  const remove = async () => {
    if (!deleting) return
    setBusy(true); setError('')
    try { const name = deleting.name; const view = await value(store.api.deleteFile({ projectId, workspaceRoot, name, expectedRevision: deleting.revision })); if (valid()) { setDeleting(undefined); setPreview(undefined); applyView(view); store.notify(`已删除资料：${name}。`) } }
    catch (e) { if (valid()) setError(errorText(e)) } finally { if (valid()) setBusy(false) }
  }
  const cleanups = state.pendingFileCleanups.filter(item => item.workspaceRoot === workspaceRoot && item.projectId === projectId)
  const visible = listing?.files.filter(file => file.name.toLowerCase().includes(filter.query.toLowerCase())) || []
  return <section className="twb-card twb-files">
    <div className="twb-section-head"><div><h2>项目资料<Hint text="上传或选择资料，交给 Agent 整理带来源的需求草稿。" /></h2></div><div className="twb-inline-actions">{listing && <Badge tone="blue">{listing.files.length} 个文件</Badge>}<button disabled={busy} onClick={() => input.current?.click()}><FileUp size={14} />选择文件</button><input ref={input} type="file" multiple hidden aria-label="上传项目资料" onChange={event => { const picked = Array.from(event.target.files || []).map(file => ({ file, name: file.name })); event.target.value = ''; setQueue(previous => [...previous, ...picked]) }} /><button disabled={busy || loading} aria-label="刷新资料列表" onClick={() => { void load() }}><RefreshCw size={14} /></button></div></div>
    <div className="twb-files-toolbar"><label className="twb-search"><Search size={15} /><input aria-label="搜索项目资料" placeholder="搜索文件名" value={filter.query} onChange={event => store.setViewFilter('files', { query: event.target.value })} /></label>{selected.length > 0 && <button disabled={busy} onClick={() => onAgent({ objective: '根据选定项目资料整理功能需求草稿', env: '', sources: selected.map(name => `${state.project!.project.path}/documents/uploads/${name}`), expected: ['读取选定资料；PDF、Word、Excel、图片使用对应能力，保留原文件', '按功能模块整理需求、验收标准与待澄清项；每条草稿注明资料文件和页码或位置', '草稿保存到当前项目需求记录，保留唯一编号与来源，交工程师审阅；不自动执行测试'] })}><Bot size={15} />交给 Agent 整理需求（{selected.length}）</button>}</div>
    {!!queue.length && <div className="twb-upload-queue"><p><strong>待上传 {queue.length} 个文件</strong> · 单文件上限 20 MiB；同名请先修改名称。</p>{queue.map((item, index) => <div key={index}><input aria-label={`上传文件名 ${index + 1}`} disabled={busy} value={item.name} onChange={event => setQueue(previous => previous.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} /><span>{size(item.file.size)}</span>{busy && (progress?.file === item.file ? <progress aria-label={item.name} value={progress.percent} max={100} /> : <small>等待上传</small>)}<button aria-label={`移除待上传文件 ${index + 1}`} disabled={busy} onClick={() => setQueue(previous => previous.filter((_, i) => i !== index))}><X size={14} /></button></div>)}<div className="twb-inline-actions"><button className="twb-primary" disabled={busy} onClick={() => { void upload() }}>上传资料</button>{busy && <button onClick={() => { cancelled.current = true }}>取消上传</button>}<span role="status">{progress && progress.file.name + ' · ' + progress.percent + '%'}</span></div></div>}
    {!!cleanups.length && <div className="twb-file-cleanup" role="alert"><p>有未完成的临时上传需要清理，清理前同名文件无法重新上传，项目也无法移除。</p>{cleanups.map(item => <div key={item.uploadId}><span><strong>{item.name}</strong><small>{item.error || '等待重试'}</small></span><button disabled={item.cleaning} onClick={() => { void store.cancelFileUpload({ workspaceRoot: item.workspaceRoot, projectId: item.projectId, uploadId: item.uploadId }, item.name).then(() => store.notify(`临时上传已清理：${item.name}。`)).catch(() => {}) }}>{item.cleaning ? '正在清理…' : '重试清理'}</button></div>)}</div>}
    {error && <div className="twb-alert" role="alert">{error}</div>}
    {deleting && <div ref={deleteDialog} className="twb-delete-confirm" onKeyDown={dialogKeys(deleteDialog, () => { if (!busy) setDeleting(undefined) })} role="alertdialog" aria-label="确认删除资料"><p>确认永久删除“{deleting.name}”？删除后不可恢复。</p><button disabled={busy} onClick={() => setDeleting(undefined)}>取消</button><button className="twb-danger" disabled={busy} onClick={() => { void remove() }}>确认删除</button></div>}
    {listError && <p role="alert" className="twb-muted">{listing ? '未能刷新，显示上次读取的资料。' : '项目资料读取失败。'} {listError} <button type="button" disabled={loading || busy} onClick={() => { void load() }}>重试读取</button></p>}
    {/* 已读取列表的表头常驻：0 文件时仍渲染表头，上传后列宽与布局不跳动；空态放进表格内的 colspan 单元格。 */}
    {loading && !listing ? <Loading label="正在读取当前项目资料…" /> : !listing ? null : <div className="twb-table-scroll" role="region" aria-label="项目资料列表" tabIndex={0}><table><thead><tr><th>选择</th><th>名称</th><th>类型</th><th>大小</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{visible.length ? visible.map(file => (<tr key={file.name}><td><input type="checkbox" aria-label={`选择资料 ${file.name}`} checked={selected.includes(file.name)} onChange={event => setSelected(previous => event.target.checked ? [...previous, file.name] : previous.filter(name => name !== file.name))} /></td><td><strong>{file.name}</strong></td><td><Badge>{file.type || '文件'}</Badge></td><td>{size(file.size)}</td><td>{new Date(file.mtime).toLocaleString()}</td><td><div className="twb-inline-actions"><button disabled={busy || !(textTypes.test(file.name) || file.type.startsWith('text/'))} onClick={() => { void read(file, false) }}><Eye size={14} />预览</button><button disabled={busy} onClick={() => { void read(file, true) }}><Download size={14} />下载</button><button className="twb-danger" disabled={busy} onClick={() => setDeleting(file)}><Trash2 size={14} />删除</button></div></td></tr>)) : (<tr><td colSpan={6}><strong>{filter.query ? '没有匹配的资料' : '还没有项目资料'}</strong><p className="twb-muted">支持需求文档、表格、图片和文本。</p></td></tr>)}</tbody></table></div>}
    {preview && <div className="twb-file-preview"><div className="twb-section-head"><h3>{preview.name}</h3><button aria-label="关闭资料预览" onClick={() => setPreview(undefined)}><X size={15} /></button></div><pre>{preview.content}</pre></div>}
  </section>
}
