import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { UiDesignAssetSummary } from '../../shared/api.js'
import type { UiEvidenceSummary, UiScreenSummary, UiSourceRef } from '../../shared/ui-design.js'
import { compareStudioScreens, studioEvidenceImage, studioPrototypeHtml, studioReviewHtml, studioScreenStates, type StudioScreenChange } from './designStudioMetadata.js'
import { errorText, value } from '../api.js'
import { Badge, Empty, Loading, formatTime, type ModuleProps, type Tone } from '../ui.js'
import { EvidenceImage } from '../WorkUiDesignSection.js'

type StudioComparison = { version: number; changes?: StudioScreenChange[]; message?: string; checksum?: string; evidence?: UiEvidenceSummary[] }
type PendingDraftAction =
  | { kind: 'close-draft'; projectId: string; designKey: string }
  | { kind: 'close-inspection'; projectId: string; designKey: string }
  | { kind: 'open-asset'; projectId: string; designKey: string; asset: UiDesignAssetSummary }

const qaTones: Record<string, Tone> = { pass: 'green', fail: 'red', blocked: 'amber', unverified: 'gray' }
const qaLabels: Record<string, string> = { pass: '通过', fail: '不通过', blocked: '已阻塞', unverified: '未验证' }

/** 确认版只读；微调另建请求，不改设计正文。 */
export function UiDesignAssets({ store, state, navigate }: ModuleProps) {
  const projectId = state.filters.projectId
  const sourceFilter = state.viewFilters['ui-design-assets']
  const sourceType = sourceFilter?.status === 'requirement' || sourceFilter?.status === 'product_document' ? sourceFilter.status : undefined
  const sourceId = sourceFilter?.query
  const sourceKey = JSON.stringify([sourceType, sourceId])
  const [query, setQuery] = useState('')
  const [qa, setQa] = useState('')
  const [snapshot, setSnapshot] = useState<{ projectId: string; sourceKey: string; assets: UiDesignAssetSummary[] }>()
  const assets = snapshot?.projectId === projectId && snapshot.sourceKey === sourceKey ? snapshot.assets : undefined
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const inspectionToken = useRef(0)
  const [evidenceView, setEvidenceView] = useState<{ path: string; url?: string; error?: string }>()
  const evidenceToken = useRef(0)
  const [selectedScreen, setSelectedScreen] = useState('')
  const [node, setNode] = useState('')
  const [instruction, setInstruction] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const writeLock = useRef(false)
  const [exporting, setExporting] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const [reviewHtml, setReviewHtml] = useState<string>()
  const [reviewUrl, setReviewUrl] = useState('')
  const [prototypeUrl, setPrototypeUrl] = useState('')
  const exportLock = useRef(false)
  const [prototype, setPrototype] = useState<{ html?: string; offlineHtml?: string; error?: string }>()
  const prototypeLock = useRef(false)
  useEffect(() => {
    if (!reviewHtml) { setReviewUrl(''); return }
    const url = URL.createObjectURL(new Blob([reviewHtml], { type: 'text/html;charset=utf-8' }))
    setReviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [reviewHtml])
  useEffect(() => {
    if (!prototype?.offlineHtml) { setPrototypeUrl(''); return }
    const url = URL.createObjectURL(new Blob([prototype.offlineHtml], { type: 'text/html;charset=utf-8' }))
    setPrototypeUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [prototype?.offlineHtml])
  const [draft, setDraft] = useState<{ path: string; original: string; html: string; preview?: string }>()
  const [draftNotice, setDraftNotice] = useState('')
  const [draftBusy, setDraftBusy] = useState(false)
  const draftLock = useRef(false)
  const [pendingDraftAction, setPendingDraftAction] = useState<PendingDraftAction | null>(null)
  const continueEditRef = useRef<HTMLButtonElement>(null)
  const confirmTriggerRef = useRef<HTMLElement | null>(null)
  const wasConfirmingDraft = useRef(false)
  const [visualDiff, setVisualDiff] = useState<{ loading?: boolean; error?: string; previous?: string; current?: string }>()
  const compareToken = useRef(0)
  const [inspection, setInspection] = useState<{ projectId: string; designId: string; version: number; message?: string; states?: { name: string; label: string }[]; sourceRefs?: UiSourceRef[]; screens?: UiScreenSummary[]; evidence?: UiEvidenceSummary[]; prototypePaths?: string[]; materials?: UiEvidenceSummary[]; asset?: UiDesignAssetSummary; comparison?: StudioComparison }>()
  const currentDesignKey = inspection ? `${inspection.projectId}:${inspection.designId}:${inspection.version}` : ''
  const draftDirty = !!draft && draft.original !== draft.html
  useEffect(() => () => { inspectionToken.current += 1; evidenceToken.current += 1; compareToken.current += 1 }, [projectId])
  useEffect(() => {
    confirmTriggerRef.current = null
    wasConfirmingDraft.current = false
    setPendingDraftAction(null)
  }, [projectId, currentDesignKey, draftDirty])
  useEffect(() => {
    if (pendingDraftAction) {
      wasConfirmingDraft.current = true
      continueEditRef.current?.focus({ preventScroll: true })
      return
    }
    if (wasConfirmingDraft.current) {
      wasConfirmingDraft.current = false
      const trigger = confirmTriggerRef.current
      confirmTriggerRef.current = null
      if (trigger && trigger !== document.body && trigger.isConnected && !trigger.matches(':disabled')) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [pendingDraftAction])
  const showEvidence = async (asset: UiDesignAssetSummary, evidence: UiEvidenceSummary): Promise<void> => {
    if (!asset.checksum) return
    const token = ++evidenceToken.current
    setEvidenceView({ path: evidence.path })
    const isCurrent = () => evidenceToken.current === token && store.getSnapshot().filters.projectId === projectId
    try {
      const file = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
        version: asset.designVersion, path: evidence.path, encoding: 'base64', expectedAcceptedChecksum: asset.checksum }))
      if (!isCurrent()) return
      const url = studioEvidenceImage(evidence.mediaType, file)
      if (!url) throw new Error('图片格式不支持或文件过大。')
      setEvidenceView({ path: evidence.path, url })
    } catch (cause) {
      if (isCurrent()) setEvidenceView({ path: evidence.path, error: errorText(cause) })
    }
  }
  const annotate = async (asset: UiDesignAssetSummary, screen: UiScreenSummary): Promise<void> => {
    if (writeLock.current || !asset.manifestChecksum || !screen.stableNodeIds.includes(node) || !instruction.trim()) return
    writeLock.current = true
    const token = inspectionToken.current
    setSaving(true)
    setNote('')
    const isCurrent = () => token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId
    try {
      await value(store.api.createUiVisualEdit({
        workId: asset.workId, projectId, designId: asset.designId, designVersion: asset.designVersion,
        expectedManifestChecksum: asset.manifestChecksum, target: { nodeId: node }, instruction: instruction.trim(),
        scope: { allowedNodeIds: [node], protectedNodeIds: [], allowTokenChanges: false,
          allowSharedComponentChanges: false, allowRouteChanges: false, allowMockChanges: false },
        expectedOutcome: [],
      }))
      if (isCurrent()) { setInstruction(''); setNote('微调请求已登记，未修改确认版。') }
    } catch (cause) {
      if (isCurrent()) setNote(errorText(cause))
    } finally {
      writeLock.current = false
      setSaving(false)
    }
  }
  const exportReview = async (): Promise<void> => {
    const asset = inspection?.asset
    const screens = inspection?.screens
    if (exportLock.current || !asset?.checksum || !screens?.length) return
    exportLock.current = true
    const token = inspectionToken.current
    const isCurrent = () => token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId
    setExporting(true); setExportNotice('')
    try {
      const evidence = inspection?.evidence ?? []
      if (evidence.length > 40) throw new Error('截图超过 40 张，无法在一个离线审阅文件中导出。')
      let imageLength = 0
      const images = new Map<string, { label: string; dataUrl: string }[]>()
      for (const item of evidence) {
        const file = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
          version: asset.designVersion, path: item.path, encoding: 'base64', expectedAcceptedChecksum: asset.checksum }))
        if (!isCurrent()) return
        const dataUrl = studioEvidenceImage(item.mediaType, file)
        if (!dataUrl) throw new Error('有一张截图无法读取，未生成不完整的审阅文件。')
        imageLength += dataUrl.length
        if (imageLength > 16 * 1024 * 1024) throw new Error('截图总大小超过离线审阅文件上限。')
        images.set(item.screenId, [...(images.get(item.screenId) ?? []), { label: item.viewport + ' · ' + item.scenario, dataUrl }])
      }
      if (!isCurrent()) return
      const html = studioReviewHtml(asset.designId + ' · v' + asset.designVersion, screens.map(item => ({ ...item, images: images.get(item.screenId) ?? [] })))
      setReviewHtml(html)
      setExportNotice('离线审阅文件已准备好。')
    } catch (cause) {
      if (isCurrent()) setExportNotice(errorText(cause))
    } finally {
      exportLock.current = false
      setExporting(false)
    }
  }
  const openPrototype = async (): Promise<void> => {
    const asset = inspection?.asset
    const paths = inspection?.prototypePaths
    if (prototypeLock.current || !asset?.checksum || !paths?.length) return
    prototypeLock.current = true
    const token = inspectionToken.current
    const current = () => token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId
    setPrototype({})
    try {
      if (paths.length > 30) throw new Error('确认版超过 30 个页面，暂不支持在一个文件中预览。')
      const pages = []
      let chars = 0
      for (const path of paths) {
        const file = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
          version: asset.designVersion, path, encoding: 'utf8', expectedAcceptedChecksum: asset.checksum }))
        if (!current()) return
        if (file.truncated || file.encoding !== 'utf8') throw new Error('原型文件未完整读取。')
        chars += file.content.length
        if (chars > 6 * 1024 * 1024) throw new Error('原型内容超过预览上限。')
        pages.push({ path, source: file.content, name: inspection?.screens?.find(screen => screen.route.replace(/^\/+/, '') === path)?.name || path })
      }
      if (current()) {
        const title = asset.designId + ' · v' + asset.designVersion
        setPrototype({ html: studioPrototypeHtml(document, title, pages, true), offlineHtml: studioPrototypeHtml(document, title, pages) })
      }
    } catch (cause) {
      if (current()) setPrototype({ error: errorText(cause) })
    } finally { prototypeLock.current = false }
  }

  const editDraft = async (path: string) => {
    const asset = inspection?.asset
    if (!asset?.checksum || draftLock.current) return
    const token = inspectionToken.current
    const current = () => token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId
    draftLock.current = true
    setDraftBusy(true); setDraftNotice('')
    try {
      const source = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
        version: asset.designVersion, path, encoding: 'utf8', expectedAcceptedChecksum: asset.checksum }))
      if (!current()) return
      if (source.truncated || source.encoding !== 'utf8') throw new Error('无法完整读取确认版。')
      setDraft({ path, original: source.content, html: source.content })
    } catch (cause) { if (current()) setDraftNotice(errorText(cause)) }
    finally { draftLock.current = false; setDraftBusy(false) }
  }
  const saveDraft = async () => {
    const asset = inspection?.asset
    if (!asset?.checksum || !draft || draftLock.current || draft.html === draft.original || !draft.html.trim()) return
    const token = inspectionToken.current
    const current = () => token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId
    draftLock.current = true
    confirmTriggerRef.current = null
    wasConfirmingDraft.current = false
    setPendingDraftAction(null)
    setDraftBusy(true); setDraftNotice('')
    try {
      const result = await value(store.api.registerUiDesignVersion({ workId: asset.workId, projectId, designId: asset.designId,
        version: asset.designVersion + 1,
        studioDraft: { fromVersion: asset.designVersion, expectedAcceptedChecksum: asset.checksum, path: draft.path, html: draft.html },
      }))
      if (current()) {
        setDraft(undefined)
        setDraftNotice('已保存为 v' + result.designVersion + ' 草稿，确认版不变。请到工作任务评审。')
      }
    } catch (cause) { if (current()) setDraftNotice(errorText(cause)) }
    finally { draftLock.current = false; setDraftBusy(false) }
  }
  const executeDraftAction = (action: PendingDraftAction) => {
    if (action.kind === 'close-draft') {
      setDraft(undefined)
      return
    }
    if (action.kind === 'close-inspection') {
      inspectionToken.current += 1
      evidenceToken.current += 1
      compareToken.current += 1
      setEvidenceView(undefined)
      setVisualDiff(undefined)
      setInspection(undefined)
      setDraft(undefined)
      return
    }
    void inspectStudio(action.asset)
  }
  const requestDraftAction = (action: PendingDraftAction) => {
    if (draftBusy || draftLock.current) return
    if (action.projectId !== projectId || store.getSnapshot().filters.projectId !== projectId) return
    if (!draft || draft.original === draft.html) {
      confirmTriggerRef.current = null
      wasConfirmingDraft.current = false
      setPendingDraftAction(null)
      executeDraftAction(action)
      return
    }
    confirmTriggerRef.current = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
    setPendingDraftAction(action)
  }
  const cancelDraftAction = () => { setPendingDraftAction(null) }
  const confirmDraftAction = () => {
    if (!pendingDraftAction || draftBusy || draftLock.current) return
    if (pendingDraftAction.projectId !== projectId || store.getSnapshot().filters.projectId !== projectId || pendingDraftAction.designKey !== currentDesignKey) {
      confirmTriggerRef.current = null
      wasConfirmingDraft.current = false
      setPendingDraftAction(null)
      return
    }
    const action = pendingDraftAction
    confirmTriggerRef.current = null
    wasConfirmingDraft.current = false
    setPendingDraftAction(null)
    executeDraftAction(action)
  }
  const compareImages = async (asset: UiDesignAssetSummary, comparison: StudioComparison, oldImage: UiEvidenceSummary, newImage: UiEvidenceSummary) => {
    if (!asset.checksum || !comparison.checksum) return
    const token = ++compareToken.current
    const isCurrent = () => token === compareToken.current && store.getSnapshot().filters.projectId === projectId
    const load = async (version: number, checksum: string, entry: UiEvidenceSummary) => {
      const file = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
        version, expectedAcceptedChecksum: checksum, path: entry.path, encoding: 'base64' }))
      const url = studioEvidenceImage(entry.mediaType, file)
      if (!url) throw new Error('截图无法完整读取或格式不支持。')
      return url
    }
    setVisualDiff({ loading: true })
    try {
      const [previous, current] = await Promise.all([load(comparison.version, comparison.checksum, oldImage), load(asset.designVersion, asset.checksum, newImage)])
      if (isCurrent()) setVisualDiff({ previous, current })
    } catch (cause) { if (isCurrent()) setVisualDiff({ error: errorText(cause) }) }
  }
  const inspectStudio = async (asset: UiDesignAssetSummary): Promise<void> => {
    const token = ++inspectionToken.current
    evidenceToken.current += 1
    confirmTriggerRef.current = null; wasConfirmingDraft.current = false; setPendingDraftAction(null)
    setEvidenceView(undefined); setPrototype(undefined); setDraft(undefined); setDraftNotice(''); setReviewHtml(undefined); compareToken.current += 1; setVisualDiff(undefined)
    setSelectedScreen(''); setNode(''); setInstruction(''); setNote(''); setExportNotice('')
    const base = { projectId, designId: asset.designId, version: asset.designVersion }
    setInspection({ ...base, message: '正在读取确认版…' })
    try {
      const result = await value(store.api.getUiDesignVersion(asset.workId, asset.designId, asset.designVersion))
      if (store.getSnapshot().filters.projectId !== projectId || token !== inspectionToken.current) return
      if (asset.integrity === 'stale' || result.warnings.length) throw new Error('设计文件已变化或无法核验，请登记新版本并重新审核。')
      if (!asset.checksum || !asset.manifestChecksum || !result.manifest || result.manifest.projectId !== projectId ||
        result.manifest.manifestChecksum !== asset.manifestChecksum || result.summary.artifactId !== asset.artifactId) {
        throw new Error('设计基线已变化，请刷新资产后重试。')
      }
      const paths = result.files.filter(file => /\.html?$/i.test(file))
      const preferred = result.manifest.entryRoute?.replace(/^\/+/, '')
      const htmlPath = (preferred && paths.includes(preferred) ? preferred : paths.find(path => path === 'index.html')) || paths[0]
      const orderedPaths = htmlPath ? [htmlPath, ...paths.filter(path => path !== htmlPath)] : []
      const materials = result.files.filter(path => /^(?:assets|images|materials)\//i.test(path) && /\.(?:png|jpe?g)$/i.test(path))
        .map(path => ({ path, mediaType: /\.png$/i.test(path) ? 'image/png' : 'image/jpeg', screenId: '', viewport: '', scenario: '' }))
      const details = { ...base, asset, prototypePaths: orderedPaths, materials, screens: result.manifest.screens, sourceRefs: result.manifest.sourceRefs,
        evidence: result.manifest.evidence.filter(entry => paths.indexOf(entry.path) < 0 && result.files.includes(entry.path) && ['image/png', 'image/jpeg'].includes(entry.mediaType)) }
      let comparison: StudioComparison | undefined
      const previousVersion = result.manifest.previousVersion
      if (previousVersion !== undefined && previousVersion < asset.designVersion) {
        try {
          const previous = await value(store.api.getUiDesignVersion(asset.workId, asset.designId, previousVersion))
          const manifest = previous.manifest
          if (previous.warnings.length || !manifest || previous.summary.status !== 'accepted' || manifest.projectId !== projectId ||
            manifest.workId !== asset.workId || manifest.designId !== asset.designId || manifest.version !== previousVersion ||
            previous.summary.manifestChecksum !== manifest.manifestChecksum) throw new Error('无法核对上一确认版。')
          comparison = { version: previousVersion, changes: compareStudioScreens(manifest.screens, result.manifest.screens), checksum: previous.summary.checksum,
            evidence: manifest.evidence.filter(item => previous.files.includes(item.path) && ['image/png', 'image/jpeg'].includes(item.mediaType)) }
        } catch {
          comparison = { version: previousVersion, message: '上一版未确认或无法读取，不参与对比。' }
        }
      }
      if (token !== inspectionToken.current || store.getSnapshot().filters.projectId !== projectId) return
      if (!htmlPath) {
        setInspection({ ...details, comparison, message: '这版设计没有登记 HTML 原型。' })
        return
      }
      const file = await value(store.api.readUiDesignFile({ workId: asset.workId, projectId, designId: asset.designId,
        version: asset.designVersion, path: htmlPath, encoding: 'utf8', expectedAcceptedChecksum: asset.checksum }))
      if (token !== inspectionToken.current || store.getSnapshot().filters.projectId !== projectId) return
      if (file.truncated || file.encoding !== 'utf8') throw new Error('原型文件未完整读取。')
      const states = studioScreenStates(file.content)
      setInspection({ ...details, comparison, states, message: states.length ? undefined : '这版原型没有声明多状态。' })
    } catch (cause) {
      if (token === inspectionToken.current && store.getSnapshot().filters.projectId === projectId) setInspection({ ...base, message: errorText(cause) })
    }
  }
  const load = useCallback(async (): Promise<void> => {
    const token = ++request.current
    if (!projectId) { setSnapshot(undefined); setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      const result = await value(store.api.listProjectUiDesignAssets(projectId, sourceType && sourceId ? { sourceType, sourceId } : undefined))
      if (token === request.current && store.getSnapshot().filters.projectId === projectId) setSnapshot({ projectId, sourceKey, assets: result })
    } catch (cause) {
      if (token !== request.current || store.getSnapshot().filters.projectId !== projectId) return
      setError(errorText(cause))

    } finally {
      if (token === request.current) setLoading(false)
    }
  }, [store, projectId, sourceType, sourceId, sourceKey])
  useEffect(() => { setQuery(''); setQa(''); void load(); return () => { request.current += 1 } }, [load])

  const comparable = (inspection?.evidence ?? []).flatMap(current => {
    const previous = inspection?.comparison?.evidence?.find(item => item.screenId === current.screenId && item.viewport === current.viewport && item.scenario === current.scenario)
    return previous ? [{ previous, current }] : []
  })
  const screen = inspection?.screens?.find(item => item.screenId === selectedScreen)
  const text = query.trim().toLowerCase()
  const rows = assets?.filter(asset => (!qa || (asset.qaResult ?? 'unverified') === qa)
    && [asset.designId, String(asset.designVersion), asset.workTitle, asset.workId]
      .some(value => value?.toLowerCase().includes(text))) ?? []

  return <section className="twb-card">
    <div className="twb-section-head">
      <div>
        <h2>设计资产</h2>
        <p className="twb-muted">当前项目已批准的工作任务设计基线及其 UI 验收结果。</p>
        {sourceType && sourceId && <p>{sourceType === 'requirement' ? '需求' : '产品文档'} · {sourceId} <button type="button" onClick={() => store.setViewFilter('ui-design-assets', { query: '', status: '' })}>查看全部设计</button></p>}
      </div>
      <button disabled={loading || !projectId} onClick={() => { void load() }}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />刷新</button>
    </div>
    {inspection?.projectId === projectId && <div className="twb-config-body" aria-label="确认版原型状态">
      <strong>{inspection.designId} · v{inspection.version} · 原型状态</strong>
      {inspection.message && <p role="status">{inspection.message}</p>}
      {!!inspection.screens?.length && <section aria-label="确认版页面">
        <h3>确认版页面</h3>
        <div className="twb-inline-actions">{inspection.screens.map(item => <button type="button" key={item.screenId}
          aria-pressed={selectedScreen === item.screenId} disabled={saving}
          onClick={() => {
            setSelectedScreen(item.screenId); setNode(''); setInstruction(''); setNote('')
            evidenceToken.current += 1; setEvidenceView(undefined)
          }}>{item.name}</button>)}</div>
        {screen && <div className="twb-config-body">
          <strong>{screen.name}</strong> <code>{screen.route}</code>
          <p>{screen.purpose}</p>
          {!!screen.reachableStates.length && <p>页面状态：{screen.reachableStates.join('、')}</p>}
          {screen.stableNodeIds.length && inspection.asset ? <form onSubmit={event => {
            event.preventDefault()
            if (inspection.asset) void annotate(inspection.asset, screen)
          }}>
            <label className="twb-work-form-field">批注目标<select value={node} disabled={saving} onChange={event => setNode(event.target.value)}>
              <option value="">选择已登记节点</option>{screen.stableNodeIds.map(id => <option key={id} value={id}>{id}</option>)}
            </select></label>
            <label className="twb-work-form-field">微调要求<textarea disabled={saving} maxLength={4000} value={instruction}
              onChange={event => setInstruction(event.target.value)} /></label>
            <button type="submit" disabled={saving || !node || !instruction.trim()}>登记微调请求</button>
            {note && <p role="status">{note}</p>}
          </form> : <p>该页面未登记可批注节点。</p>}
        </div>}
      </section>}
      {!!inspection.evidence?.length && inspection.asset && <section className="twb-studio-evidence" aria-label="确认版截图">
        <h3>确认版截图</h3>
        <div className="twb-inline-actions">{inspection.evidence.filter(entry => !screen || entry.screenId === screen.screenId).map((entry, index) => <button key={entry.path + index} type="button"
          aria-pressed={evidenceView?.path === entry.path} onClick={() => { if (inspection.asset) void showEvidence(inspection.asset, entry) }}>
          {inspection.screens?.find(screen => screen.screenId === entry.screenId)?.name ?? entry.screenId} · {entry.viewport} · {entry.scenario}
        </button>)}</div>
        {evidenceView && inspection.evidence.some(entry => entry.path === evidenceView.path) && (
          <EvidenceImage
            className="twb-studio-media-frame"
            src={evidenceView.url}
            alt={evidenceView.path}
            loading={!evidenceView.url && !evidenceView.error}
            error={evidenceView.error}
            emptyLabel="正在读取确认版截图…"
          />
        )}
      </section>}
      {inspection.asset && <details className="twb-studio-evidence">
        <summary>本地设计素材 · {inspection.materials?.length ?? 0}</summary>
        <p className="twb-muted">来自确认版的项目内图片，不从网络下载素材。</p>
        {inspection.materials?.length ? <div className="twb-inline-actions">{inspection.materials.map(entry => <button type="button" key={entry.path}
          aria-pressed={evidenceView?.path === entry.path} onClick={() => { if (inspection.asset) void showEvidence(inspection.asset, entry) }}>{entry.path}</button>)}</div>
          : <p>这一版没有登记本地 PNG / JPEG 素材。</p>}
        {evidenceView && inspection.materials?.some(entry => entry.path === evidenceView.path) && (
          <EvidenceImage
            className="twb-studio-media-frame"
            src={evidenceView.url}
            alt={evidenceView.path}
            loading={!evidenceView.url && !evidenceView.error}
            error={evidenceView.error}
            emptyLabel="正在读取素材…"
          />
        )}
      </details>}
      {inspection.comparison && <section aria-label="页面结构版本对比">
        <h3>页面结构对比 · v{inspection.comparison.version} → v{inspection.version}</h3>
        {inspection.comparison.message ? <p>{inspection.comparison.message}</p>
          : inspection.comparison.changes?.length ? <ul>{inspection.comparison.changes.map(change => <li key={change.screenId}>
            {{ added: '新增', removed: '移除', changed: '调整' }[change.kind]} · {change.name}
          </li>)}</ul> : <p>页面名称、入口和状态未变。</p>}
        {!!comparable.length && inspection.comparison.checksum && inspection.asset && <details className="twb-studio-evidence">
          <summary>并排比较确认版截图</summary>
          <div className="twb-inline-actions">{comparable.map(({ previous, current }, index) => <button key={current.path + index} type="button" onClick={() => { if (inspection.asset && inspection.comparison) void compareImages(inspection.asset, inspection.comparison, previous, current) }}>{current.screenId} · {current.viewport} · {current.scenario}</button>)}</div>
          {visualDiff && <div className="twb-studio-visual-diff">
            <figure>
              <figcaption>上一确认版 · v{inspection.comparison.version}</figcaption>
              <EvidenceImage
                className="twb-studio-diff-frame"
                src={visualDiff.previous}
                alt="上一确认版截图"
                loading={visualDiff.loading}
                error={visualDiff.error}
                emptyLabel="正在读取上一确认版截图…"
              />
            </figure>
            <figure>
              <figcaption>当前确认版 · v{inspection.version}</figcaption>
              <EvidenceImage
                className="twb-studio-diff-frame"
                src={visualDiff.current}
                alt="当前确认版截图"
                loading={visualDiff.loading}
                error={visualDiff.error}
                emptyLabel="正在读取当前确认版截图…"
              />
            </figure>
          </div>}
        </details>}
      </section>}
      {!!inspection.states?.length && <ul>{inspection.states.map(item => <li key={item.name}>{item.label} · {item.name}</li>)}</ul>}
      {!!inspection.sourceRefs?.length && <section aria-label="设计来源">
        <h3>关联需求与文档</h3><ul>{inspection.sourceRefs.filter(ref => ref.sourceType === 'requirement' || ref.sourceType === 'product_document').map((ref, index) => <li key={ref.sourceType + ref.sourceId + index}>
          {ref.sourceType === 'requirement' ? <button type="button" onClick={() => {
            store.setViewFilter('requirements', { query: ref.sourceId, module: '', lifecycle: '', status: '', priority: '' })
            navigate('requirements')
          }}>需求 · {ref.sourceId}</button> : <button type="button" onClick={() => {
            const path = (ref.locator || ref.sourceId).split('#')[0]
            if (!path) return
            navigate('docs'); void store.readDocument(path)
          }}>文档 · {ref.sourceId}</button>}
          {ref.locator && ref.locator !== ref.sourceId && <small> · {ref.locator}</small>}
          {ref.sourceRevision && <small>来源版本 {ref.sourceRevision}</small>}
        </li>)}</ul>
      </section>}
      {!!inspection.prototypePaths?.length && <button type="button" disabled={!!prototype && !prototype.html && !prototype.error} onClick={() => { void openPrototype() }}>打开交互预览</button>}
      {prototype && (prototype.html ? <section aria-label="原型交互预览"><iframe sandbox="" title="原型交互预览" className="twb-studio-prototype" srcDoc={prototype.html} />
        {prototypeUrl && <a className="twb-button" href={prototypeUrl} download={inspection.designId + '-v' + inspection.version + '-prototype.html'}>下载离线交互稿</a>}</section>
        : <p role="status">{prototype.error ?? '正在生成隔离预览…'}</p>)}
      {!!inspection.prototypePaths?.length && <section aria-label="原型草稿编辑">
        <h3>编辑草稿</h3>
        <p>在确认版基础上编辑一个页面；保存会创建新的待评审版本，不会覆盖确认版。</p>
        {!draft && <label>选择要编辑的 HTML 页面 <select aria-label="选择草稿页面" defaultValue="" disabled={draftBusy}
          onChange={event => { if (event.target.value) void editDraft(event.target.value) }}>
          <option value="">选择页面</option>{inspection.prototypePaths.map(path => <option key={path}>{path}</option>)}
        </select></label>}
        {draft && <form onSubmit={event => { event.preventDefault(); void saveDraft() }}>
          <label className="twb-work-form-field">{draft.path}<textarea rows={12} aria-label="草稿 HTML 源码" value={draft.html} maxLength={2 * 1024 * 1024}
            disabled={draftBusy} onChange={event => setDraft({ ...draft, html: event.target.value, preview: undefined })} /></label>
          <div className="twb-inline-actions">
            <button type="button" disabled={draftBusy} onClick={() => {
              try { setDraft({ ...draft, preview: studioPrototypeHtml(document, '页面草稿', [{ path: draft.path, name: draft.path, source: draft.html }], true) }); setDraftNotice('') }
              catch (cause) { setDraftNotice(errorText(cause)) }
            }}>预览草稿</button>
            <button type="submit" disabled={draftBusy || draft.html === draft.original || !draft.html.trim()}>另存待评审版</button>
            <button type="button" disabled={draftBusy} onClick={() => { setDraft({ ...draft, html: draft.original, preview: undefined }); setDraftNotice('') }}>重置本次编辑</button>
            <button type="button" disabled={draftBusy} onClick={() => { requestDraftAction({ kind: 'close-draft', projectId, designKey: currentDesignKey }) }}>关闭草稿</button>
          </div>
          {pendingDraftAction && pendingDraftAction.projectId === projectId && pendingDraftAction.designKey === currentDesignKey && (
            <div className="twb-alert" role="alert" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); cancelDraftAction() } }}>
              <span>{pendingDraftAction.kind === 'close-draft'
                ? '当前草稿有未保存修改，关闭草稿将放弃这些改动。'
                : pendingDraftAction.kind === 'close-inspection'
                  ? '当前草稿有未保存修改，关闭设计将放弃这些改动。'
                  : `当前草稿有未保存修改，打开 ${pendingDraftAction.asset.designId} · v${pendingDraftAction.asset.designVersion} 将放弃这些改动。`}</span>
              <div className="twb-inline-actions">
                <button type="button" ref={continueEditRef} disabled={draftBusy} onClick={cancelDraftAction}>继续编辑</button>
                <button type="button" className="twb-danger" disabled={draftBusy} onClick={confirmDraftAction}>{pendingDraftAction.kind === 'close-draft'
                  ? '放弃并关闭草稿'
                  : pendingDraftAction.kind === 'close-inspection'
                    ? '放弃并关闭设计'
                    : '放弃并打开所选设计'}</button>
              </div>
            </div>
          )}
          {draft.preview && <iframe sandbox="" title="草稿预览" aria-label="未批准草稿预览" className="twb-studio-prototype" srcDoc={draft.preview} />}
        </form>}
        {draftNotice && <p role="status">{draftNotice}</p>}
      </section>}
      {inspection.asset && !!inspection.screens?.length && <button type="button" disabled={exporting} onClick={() => { void exportReview() }}>准备离线审阅文件</button>}
      {reviewUrl && <div><a className="twb-button" href={reviewUrl} download={inspection.designId + '-v' + inspection.version + '-review.html'}>下载离线审阅</a></div>}
      {exportNotice && <p role="status">{exportNotice}</p>}
      <div><button type="button" disabled={draftBusy} onClick={() => { requestDraftAction({ kind: 'close-inspection', projectId, designKey: currentDesignKey }) }}>关闭</button></div>
    </div>}
    {error && <div className="twb-alert" role="alert"><strong>设计资产读取失败</strong><span>{error}</span>
      {assets && <span>显示上次成功读取的设计基线。</span>}
      <button type="button" disabled={loading} onClick={() => { void load() }}>重试</button></div>}
    {!!assets?.length && <div className="twb-inline-actions">
      <label>搜索设计基线 <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="设计编号、版本或工作任务" /></label>
      <label>UI 验收 <select value={qa} onChange={event => setQa(event.target.value)}>
        <option value="">全部结果</option>{Object.entries(qaLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>}
    {!projectId
      ? <Empty title="先选择项目"><p>设计资产按项目范围展示；在顶部选择项目后再查看。</p></Empty>
      : !error && assets === undefined
        ? <Loading label="正在读取设计资产…" />
        : !assets ? null : !assets.length
            ? <Empty title={sourceType ? '未找到与此来源关联的确认版设计' : '还没有已批准的 UI 设计基线'}><p>在工作任务详情的「UI 设计」区登记版本、提交评审并批准后，会出现在这里。</p><button onClick={() => navigate('work-center')}>去工作任务</button></Empty>
            : !rows.length ? <Empty title="没有匹配的设计基线" action={<button type="button" onClick={() => { setQuery(''); setQa('') }}>清除筛选</button>} /> : <div className="twb-ui-design-table-wrap" role="region" aria-label="设计基线列表" tabIndex={0}>
              <table className="twb-ui-design-table">
                <caption>已批准设计基线</caption>
                <thead><tr><th>设计 / 版本</th><th>工作任务</th><th>状态</th><th>Manifest</th><th>UI 验收</th><th>项目索引</th><th>更新于</th></tr></thead>
                <tbody>{rows.map(asset => <tr key={asset.artifactId}>
                  <td><strong>{asset.designId}</strong><small>v{asset.designVersion} · Artifact v{asset.artifactVersion}</small>
                    <button type="button" disabled={draftBusy} onClick={() => { requestDraftAction({ kind: 'open-asset', projectId, designKey: currentDesignKey, asset }) }}>打开确认版设计</button></td>
                  <td><button type="button" onClick={() => { store.setViewFilter('work-center', { query: asset.workId }); navigate('work-center') }}>{asset.workTitle || '打开工作'}</button><small>{asset.workId}</small></td>
                  <td>{asset.integrity === 'stale' ? <Badge tone="red">基线待复审</Badge> : <Badge tone="green">已批准</Badge>}</td>
                  <td><code>{asset.manifestChecksum ? asset.manifestChecksum.slice(0, 12) : '未记录'}</code></td>
                  <td>{asset.qaResult ? <Badge tone={qaTones[asset.qaResult] ?? 'gray'}>{qaLabels[asset.qaResult] ?? asset.qaResult}</Badge> : <span className="twb-muted">未验收</span>}</td>
                  <td>{asset.promoted ? <Badge tone="green">已晋升</Badge> : <Badge tone="gray">未晋升</Badge>}</td>
                  <td>{formatTime(asset.updatedAt)}</td>
                </tr>)}</tbody>
              </table>
            </div>}
  </section>
}
