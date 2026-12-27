import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Boxes, FileText, Link2, Network, RefreshCw, TriangleAlert } from 'lucide-react'
import { Badge, Card, Empty, Loading, Status, formatTime, type ModuleProps, type Tone } from '../ui.js'
import { errorText, value } from '../api.js'
import type { Work } from '../../shared/api.js'
import type { SectionId } from '../navigation.js'
import { ASSET_KIND_LABEL, buildAssetIndex, countAssets, neighbours, versionLabel, type AssetKind, type AssetNode } from '../relations.js'
import { productDocStateLabel } from './ProductDocs.js'

/** 矩阵与清单的上限：超出的行只保留计数，避免一个大项目把页面撑成不可读的长表。 */
const MATRIX_LIMIT = 40
const GAP_LIMIT = 50
const DOCUMENT_LIMIT = 50
const ANCHOR_LIMIT = 120

export function buildProjectArtifactBacklinks(projectWorks: readonly Work[], projectId: string) {
  return projectWorks.flatMap(work =>
    (work.artifactPromotions ?? []).filter(promotion => promotion.projectId === projectId).map(promotion => ({
      work, promotion,
      artifact: work.artifacts.find(item => item.artifactId === promotion.artifactId),
      decision: work.artifactDecisions.find(item => item.decisionId === promotion.decisionId),
    })),
  ).sort((a, b) => b.promotion.createdAt.localeCompare(a.promotion.createdAt))
}

/**
 * 项目共同资产：项目积累了什么、彼此怎么关联、关联哪里断了。
 * 所有关系都从既有资产字段派生（relations.ts），页面只读，不新增关系台账。
 */
export function ProjectAssets({ store, state, navigate }: Pick<ModuleProps, 'store' | 'state' | 'navigate'>) {
  const projectId = state.filters.projectId
  const assets = state.assets?.projectId === projectId ? state.assets : undefined
  const documents = state.documents?.projectId === projectId ? state.documents : undefined
  const automation = state.automation?.projectId === projectId ? state.automation : undefined
  const loading = state.loading.includes('assets') || state.loading.includes('documents') || state.loading.includes('automation')
  const [anchor, setAnchor] = useState('')
  const [projectWorks, setProjectWorks] = useState<Work[]>()
  const [worksLoading, setWorksLoading] = useState(false)
  const [worksRefreshing, setWorksRefreshing] = useState(false)
  const [worksError, setWorksError] = useState('')
  const loadProjectWorks = useCallback(async (silent = false) => {
    if (!projectId) { setProjectWorks([]); return }
    if (silent) setWorksRefreshing(true)
    else setWorksLoading(true)
    setWorksError('')
    try { setProjectWorks(await value(store.api.listProjectWorks({ projectId, limit: 100 }))) }
    catch (error) { setWorksError(errorText(error)) }
    finally { setWorksLoading(false); setWorksRefreshing(false) }
  }, [store, projectId])
  useEffect(() => { setProjectWorks(undefined); void loadProjectWorks() }, [loadProjectWorks])
  const promotionBacklinks = useMemo(() => buildProjectArtifactBacklinks(projectWorks ?? [], projectId), [projectWorks, projectId])
  const openSourceWork = (workId: string) => {
    store.setViewFilter('work-center', { query: workId })
    navigate('work-center')
  }
  const openPromotedAsset = (targetType: 'requirement' | 'proposal' | 'defect' | 'ui_baseline', assetId: string) => {
    const section: SectionId = targetType === 'requirement' ? 'requirements' : targetType === 'proposal' ? 'proposals' : targetType === 'defect' ? 'defects' : 'assets'
    store.setViewFilter(section, { query: assetId, module: '' })
    navigate(section)
  }
  useEffect(() => {
    if (!projectId) return
    const snapshot = store.getSnapshot()
    if (snapshot.assets?.projectId !== projectId) void store.loadAssets()
    if (snapshot.documents?.projectId !== projectId) void store.loadDocuments()
    if (snapshot.automation?.projectId !== projectId) void store.loadAutomation()
  }, [store, projectId])

  const index = useMemo(() => buildAssetIndex({ assets, automation, documents }), [assets, automation, documents])
  const counts = useMemo(() => countAssets(index), [index])
  const anchors = useMemo(() => [...index.nodes.values()].filter(node => node.kind === 'module' || node.kind === 'requirement').slice(0, ANCHOR_LIMIT), [index])
  const activeAnchor = index.nodes.get(anchor) ?? anchors[0]
  const groups = activeAnchor ? neighbours(index, activeAnchor.id) : []
  const gaps = index.gaps.slice(0, GAP_LIMIT)

  const open = (page: SectionId, filter: { module?: string; query?: string } = {}): void => {
    store.setViewFilter(page, { query: filter.query ?? '', module: filter.module ?? '' })
    navigate(page)
  }
  const openNode = (node: AssetNode): void => {
    const raw = node.id.slice(node.id.indexOf(':') + 1)
    if (node.kind === 'module') { open('requirements', { module: raw }); return }
    if (node.kind === 'productDoc') { open('docs', { module: node.module }); return }
    if (node.kind === 'document') { open('files', { query: raw }); return }
    open(node.section, { module: node.module, query: node.kind === 'requirement' || node.kind === 'case' ? raw : '' })
  }

  /** 模块矩阵：一行一个模块；单元格计数来自资产投影，点进去带上模块筛选。 */
  const modules = (assets?.modules ?? []).slice(0, MATRIX_LIMIT)
  const moduleCell = (moduleId: string, page: SectionId, label: string, detail?: string) =>
    <button className="twb-matrix-cell" onClick={() => open(page, { module: moduleId })}>{label}{detail && <small>{detail}</small>}</button>
  const docOf = (moduleId: string) => assets?.productDocs?.modules.find(row => row.moduleId === moduleId)

  if (!projectId) return <div className="twb-project-workbench"><Card body={false}><p className="twb-muted">先选择一个项目，再查看它的共同资产。</p></Card></div>

  return <div className="twb-project-workbench">
    <Card label="资产概览" title="资产概览" icon={<Boxes size={18} />} hint="项目里已经积累的资产类型与数量；这里只读，不替代各专业页的台账。">
      <div className="twb-asset-counts">
        {(['requirement', 'case', 'automation', 'api', 'defect', 'proposal', 'feedback', 'document'] as AssetKind[]).map(kind =>
          <div key={kind} className="twb-asset-count"><span>{ASSET_KIND_LABEL[kind]}</span><strong>{assets ? counts[kind] : '待确认'}</strong></div>)}
      </div>
      {!assets && loading && <Loading label="正在读取项目资产…" />}
      {!assets && !loading && <p className="twb-muted">资产快照暂不可用，数量按待确认处理。</p>}
    </Card>

    <Card label="模块矩阵" title="模块矩阵" icon={<Network size={18} />} hint="一行一个模块，横向看这个模块的需求、用例、接口、缺陷和文档；单元格可直接进入对应专业页。">
      {!modules.length
        ? <p className="twb-muted">{loading ? '正在读取模块…' : !assets ? '模块数据暂不可用。' : '还没有声明模块，先去需求页维护模块树。'}</p>
        : <div className="twb-matrix-scroll" role="region" aria-label="资产模块矩阵" tabIndex={0}><table className="twb-matrix">
          <thead><tr><th scope="col">模块</th><th scope="col">产品文档</th><th scope="col">需求</th><th scope="col">功能用例</th><th scope="col">接口 / 场景</th><th scope="col">缺陷</th><th scope="col">方案</th><th scope="col">文档</th></tr></thead>
          <tbody>{modules.map(module => {
            const doc = docOf(module.id)
            const requirementTotal = module.requirementsTotal ?? module.requirements
            const draftRequirements = module.draftRequirements ?? 0
            const pendingCases = (assets?.functionalCases ?? []).filter(row => row.module === module.id && !row.reviewed).length
            const unlinkedCases = (assets?.functionalCases ?? []).filter(row => row.module === module.id && !(row.requirementIds ?? []).length).length
            const openDefects = (assets?.defects ?? []).filter(row => row.module === module.id && row.status !== 'closed').length
            const draftProposals = (assets?.proposals ?? []).filter(row => row.module === module.id && row.status === 'draft').length
            const apis = (automation?.apis ?? []).filter(row => row.module === module.id).length
            const apiCases = (automation?.apiCases ?? []).filter(row => row.module === module.id).length
            const scenarios = (automation?.scenarios ?? []).filter(row => row.module === module.id).length
            const fileCount = (documents?.documents ?? []).filter(row => row.module === module.id).length
            return <tr key={module.id}>
              <th scope="row">{module.name || module.id}</th>
              <td>{doc ? moduleCell(module.id, 'docs', productDocStateLabel(doc.state), doc.version ? versionLabel(doc.version) : undefined) : <span className="twb-muted">待确认</span>}</td>
              <td>{moduleCell(module.id, 'requirements', String(requirementTotal), `基线 ${module.requirements}${draftRequirements ? ` · 草稿 ${draftRequirements}` : ''}`)}</td>
              <td>{moduleCell(module.id, 'cases', String(module.functionalCases), `待评审 ${pendingCases} · 已实现 ${module.implementedCases}${unlinkedCases ? ` · 未关联需求 ${unlinkedCases}` : ''}`)}</td>
              <td>{moduleCell(module.id, 'automation', `${apis} / ${apiCases + scenarios}`, apiCases + scenarios ? `单接口 ${apiCases} · 场景 ${scenarios}` : '暂无自动化资产')}</td>
              <td>{moduleCell(module.id, 'defects', String(openDefects), openDefects ? '未关闭' : '无未关闭')}</td>
              <td>{moduleCell(module.id, 'proposals', String(draftProposals), '草稿')}</td>
              <td>{moduleCell(module.id, 'files', String(fileCount))}</td>
            </tr>
          })}</tbody>
        </table></div>}
      {(assets?.modules.length ?? 0) > MATRIX_LIMIT && <p className="twb-muted">模块较多，仅显示前 {MATRIX_LIMIT} 个；完整清单在「需求 · 需求」的模块筛选里。</p>}
    </Card>

    <Card label="关系视图" title="关系视图" icon={<Link2 size={18} />} hint="选一个锚点资产，看它一跳以内的关系；关系只来自既有字段，引用缺失时不画边。">
      {!anchors.length
        ? <p className="twb-muted">{loading ? '正在读取资产…' : '还没有可作锚点的模块或需求。'}</p>
        : <>
          <label className="twb-anchor-select"><span>锚点资产</span>
            <select aria-label="关系锚点" value={activeAnchor?.id ?? ''} onChange={event => setAnchor(event.target.value)}>
              {anchors.map(node => <option key={node.id} value={node.id}>{ASSET_KIND_LABEL[node.kind]} · {node.label}</option>)}
            </select>
          </label>
          {activeAnchor && <div className="twb-anchor">
            <div className="twb-anchor-head" aria-live="polite"><strong>{ASSET_KIND_LABEL[activeAnchor.kind]} · {activeAnchor.label}</strong><Status value={activeAnchor.detail ?? ''} /><button className="twb-link" onClick={() => openNode(activeAnchor)}>打开来源<FileText size={13} /></button></div>
            {!groups.length
              ? <p className="twb-muted">这个资产还没有任何已登记的关系；去下面的「关联缺口」看看需要先补哪一条。</p>
              : <div className="twb-relation-groups">{groups.map(group => <section key={group.label} className="twb-relation-group">
                <h3>{group.label}<span className="twb-muted"> · {group.nodes.length}</span></h3>
                <ul>{group.nodes.slice(0, 8).map(node => <li key={node.id}>
                  <button className="twb-link" onClick={() => openNode(node)}>{ASSET_KIND_LABEL[node.kind]} · {node.label}</button>
                  <button className="twb-link twb-muted" onClick={() => setAnchor(node.id)}>设为锚点</button>
                </li>)}</ul>
                {group.nodes.length > 8 && <p className="twb-muted">还有 {group.nodes.length - 8} 条同类关系。</p>}
              </section>)}</div>}
          </div>}
        </>}
    </Card>

    <Card label="关联缺口" title="关联缺口" icon={<TriangleAlert size={18} />} hint="只报「有资产但关系断了」的情况，不把空模块当成缺口。">
      {!gaps.length
        ? <p className="twb-muted">{loading ? '正在检查关联…' : '当前没有发现关联缺口。'}</p>
        : <><ul className="twb-gap-list">{gaps.map(gap => <li key={gap.id}>
          <div><strong>{gap.title}</strong><p className="twb-muted">{gap.detail}</p></div>
          <button className="twb-link" onClick={() => open(gap.section, { module: gap.module, query: gap.query })}>去处理</button>
        </li>)}</ul>
        {index.gaps.length > GAP_LIMIT && <p className="twb-muted">共 {index.gaps.length} 条，先显示前 {GAP_LIMIT} 条。</p>}</>}
    </Card>

    <Card label="任务成果回链" title="任务成果回链" icon={<Link2 size={18} />}
      hint="从正式项目资产反查来源工作任务、成果版本与人工晋升决定。这里读取工作任务记录，不复制项目资产正文。"
      actions={<button disabled={worksLoading || worksRefreshing} onClick={() => void loadProjectWorks(true)}><RefreshCw size={13} className={worksRefreshing ? 'twb-spin' : ''} />{worksRefreshing ? '正在刷新…' : '刷新'}</button>}>
      {worksError && <div className="twb-alert" role="alert"><strong>成果来源读取失败</strong><span>{worksError}</span><button onClick={() => void loadProjectWorks(true)}>重试</button></div>}
      {worksLoading && !projectWorks ? <Loading label="正在读取项目关联 Work…" />
        : !projectWorks?.length ? <Empty title="当前项目还没有关联工作任务"><p>将工作任务关联到本项目后，正式资产晋升记录会出现在这里。</p></Empty>
        : !promotionBacklinks.length ? <Empty title="尚无任务成果晋升记录"><p>当前关联工作任务尚未把已接受的成果晋升为本项目的正式资产。</p></Empty>
        : <div className="twb-work-asset-backlinks">
          {promotionBacklinks.map(({ work, promotion, artifact, decision }) => {
            const state: Record<typeof promotion.status, { label: string; tone: Tone }> = {
              pending: { label: '等待写入', tone: 'amber' },
              failed: { label: '晋升失败', tone: 'red' },
              succeeded: { label: '已晋升', tone: 'green' },
            }
            const targetLabel = promotion.targetType === 'requirement' ? '需求版本草稿' : promotion.targetType === 'proposal' ? '方案' : '缺陷'
            const sourceVersion = artifact?.versions.find(version => version.version === promotion.artifactVersion)
            return <article key={promotion.promotionId}>
              <div className="twb-work-asset-backlink-heading">
                <div><strong>{artifact?.title || promotion.artifactId}</strong><small>{work.title} · Artifact v{promotion.artifactVersion} · {formatTime(promotion.createdAt)}</small></div>
                <Badge tone={state[promotion.status].tone}>{state[promotion.status].label}</Badge>
              </div>
              <dl>
                <div><dt>正式资产</dt><dd>{targetLabel} · {promotion.targetAssetId || '尚未创建'}</dd></div>
                <div><dt>资产版本</dt><dd>{promotion.targetRevision ? `revision ${promotion.targetRevision}` : '——'}{promotion.targetVersionId ? ` · ${promotion.targetVersionId}` : ''}</dd></div>
                <div><dt>来源工作任务</dt><dd><code>{work.workId}</code></dd></div>
                <div><dt>源 Artifact</dt><dd><code>{promotion.artifactId}</code> · {sourceVersion?.checksum ? `SHA256 ${sourceVersion.checksum.slice(0, 16)}…` : '未记录 checksum'}</dd></div>
                {decision && <div><dt>晋升决策</dt><dd>{decision.rationale} · {decision.decidedBy || decision.requestedBy}</dd></div>}
              </dl>
              {promotion.errorMessage && <p className="twb-tone-red">{promotion.errorCode} · {promotion.errorMessage}</p>}
              <div className="twb-work-asset-backlink-actions"><div><button className="twb-link" onClick={() => openSourceWork(work.workId)}>打开来源工作任务 <ArrowUpRight size={13} /></button>{promotion.status === 'succeeded' && promotion.targetAssetId && <button className="twb-link" onClick={() => openPromotedAsset(promotion.targetType, promotion.targetAssetId!)}>打开正式资产 <ArrowUpRight size={13} /></button>}</div><span className="twb-muted">创建于 {formatTime(promotion.createdAt)} · 更新于 {formatTime(promotion.updatedAt)}</span></div>
            </article>
          })}
        </div>}
    </Card>
    <Card label="项目文档" title="项目文档" icon={<FileText size={18} />}>
      {!documents
        ? <p className="twb-muted">{loading ? '正在读取项目文档…' : '项目文档暂不可用。'}</p>
        : !documents.documents.length ? <p className="twb-muted">项目里还没有文档。</p>
          : <><ul className="twb-doc-list">{documents.documents.slice(0, DOCUMENT_LIMIT).map(document => {
            const doc = docOf(document.module)
            return <li key={document.path}><button className="twb-link" onClick={() => open('files', { query: document.path.split('/').pop() ?? document.path })}>{document.title || document.path}</button><span className="twb-muted">{document.module} · {document.path}</span>{doc && <span className="twb-badge">{productDocStateLabel(doc.state)}</span>}</li>
          })}</ul>
          {documents.documents.length > DOCUMENT_LIMIT && <p className="twb-muted">共 {documents.documents.length} 篇，仅显示前 {DOCUMENT_LIMIT} 篇；完整清单在「需求 · 项目资料」。</p>}
          <button className="twb-link" onClick={() => navigate('files')}>打开项目资料<FileText size={13} /></button></>}
    </Card>
  </div>
}
