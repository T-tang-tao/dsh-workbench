import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const workCenter = readFileSync(new URL('../../src/client/WorkCenter.tsx', import.meta.url), 'utf8')
const section = readFileSync(new URL('../../src/client/WorkUiDesignSection.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../../src/client/styles.css', import.meta.url), 'utf8')
const navigation = readFileSync(new URL('../../src/client/navigation.ts', import.meta.url), 'utf8')
const uiScenario = readFileSync(new URL('../../src/scenarios/definitions/ui-design.ts', import.meta.url), 'utf8')
const uiContribution = readFileSync(new URL('../../src/scenarios/client/ui-design.tsx', import.meta.url), 'utf8')
const scenarioComposition = readFileSync(new URL('../../src/scenarios/client/index.ts', import.meta.url), 'utf8')
const workbench = readFileSync(new URL('../../src/client/Workbench.tsx', import.meta.url), 'utf8')
const assetsView = readFileSync(new URL('../../src/client/modules/UiDesignAssets.tsx', import.meta.url), 'utf8')

describe('Work UI design section', () => {
  it('is mounted inside Work detail without adding global navigation', () => {
    expect(workCenter).toContain("import { WorkUiDesignSection } from './WorkUiDesignSection.js'")
    expect(workCenter).toContain('<WorkUiDesignSection api={api} work={work} readOnly={readOnly} onWorkUpdated={onWorkUpdated} />')
    expect(workCenter).toContain('<WorkArtifactSection api={api} work={work} readOnly={readOnly} onWorkUpdated={onWorkUpdated} />')
  })

  it('uses the host UI design endpoints and keeps the existing navigation untouched', () => {
    expect(section).toContain('api.listUiDesignVersions')
    expect(section).toContain('api.listUiDesignDrafts')
    expect(section).toContain('api.registerUiDesignVersion')
    expect(section).toContain('api.getUiDesignVersion')
    expect(section).toContain('api.readUiDesignFile')
    expect(section).toContain('api.generateUiHandoff')
    expect(section).toContain('api.recordUiImpact')
    expect(section).not.toContain("name: 'conversation")
    expect(section).not.toContain('<iframe')
  })

  it('renders static evidence with explicit unverified wording and theme tokens', () => {
    expect(section).toContain('unverified')
    expect(section).toContain('没有截图证据')
    expect(section).toContain('data:${item.mediaType};base64')
    expect(css).toContain('.twb-ui-design-layout')
    expect(css).toContain('var(--twb-border)')
    expect(css).toContain('var(--twb-soft)')
  })

  it('offers project linking when the Work has no project', () => {
    expect(section).toContain('api.linkWorkProject')
    expect(section).toContain('api.workspace()')
    expect(section).toContain('aria-label="关联项目"')
    expect(section).toContain('先关联项目，才能在设计工作区创建和登记原型版本')
  })

  it('adds a read-only project design asset view under the development group', () => {
    expect(uiScenario).toContain("id: 'ui-design-assets'")
    expect(uiScenario).toContain("label: '设计资产'")
    expect(uiScenario).toContain("group: 'development'")
    expect(navigation).toContain('scenarioNavigation.map')
    expect(uiContribution).toContain("id: 'ui-design-assets', render: props => <UiDesignAssets {...props} />")
    expect(scenarioComposition).toContain("{ id: 'ui-design', pages: uidesign }")
    expect(workbench).toContain('scenarioPage(activeSection)')
    expect(workbench).toContain('pageContribution?.render')
    expect(assetsView).toContain('listProjectUiDesignAssets')
    expect(assetsView).toContain('已批准的工作任务设计基线')
    expect(assetsView).toContain('UI 验收')
    expect(assetsView).toContain('项目索引')
  })

  it('offers project promotion for an accepted baseline', () => {
    expect(section).toContain('promoteWorkArtifact')
    expect(section).toContain("targetType: 'ui_baseline'")
    expect(section).toContain('晋升项目资产')
  })

  it('offers browser-aware UI QA evidence recording', () => {
    expect(section).toContain('api.recordUiQa')
    expect(section).toContain('记录 UI 验收')
    expect(section).toContain('浏览器/环境不可用')
    expect(section).toContain('implementation-regression')
  })

  it('records visual edit requests with a stable node and scope lock', () => {
    expect(section).toContain('api.createUiVisualEdit')
    expect(section).toContain('创建视觉微调请求')
    expect(section).toContain('稳定节点')
    expect(section).toContain('allowTokenChanges')
  })

  it('keeps read-only mode from offering edits', () => {
    expect(section).toContain('readOnly = false')
    expect(section).toContain('disabled={readOnly}')
    expect(section).toContain("{!readOnly && detail.summary.status !== 'superseded' &&")
    expect(section).toContain('此版本已被后继版本替代，仅供查看。')
  })

  it('replaces window.confirm in UiDesignAssets with inline draft confirmation and stale/busy guards', () => {
    expect(assetsView).not.toContain('window.confirm')
    expect(assetsView).toContain('type PendingDraftAction')
    expect(assetsView).toContain("kind: 'close-draft'")
    expect(assetsView).toContain("kind: 'close-inspection'")
    expect(assetsView).toContain("kind: 'open-asset'")
    expect(assetsView).toContain('role="alert"')
    expect(assetsView).toContain('继续编辑')
    expect(assetsView).toContain('放弃并关闭草稿')
    expect(assetsView).toContain('放弃并关闭设计')
    expect(assetsView).toContain('放弃并打开所选设计')
    expect(assetsView).toContain('continueEditRef')
    expect(assetsView).toContain('confirmTriggerRef')
    expect(assetsView).toContain('if (draftBusy || draftLock.current) return')
    expect(assetsView).toContain('pendingDraftAction.projectId !== projectId || store.getSnapshot().filters.projectId !== projectId || pendingDraftAction.designKey !== currentDesignKey')
    expect(assetsView).toContain('inspectionToken.current')
    expect(assetsView).toContain('evidenceToken.current')
    expect(assetsView).toContain('compareToken.current')
  })

  it('uses unified responsive media frames and resets 1x1 placeholder state across src changes', () => {
    expect(section).toContain('export function EvidenceImage')
    expect(section).toContain('placeholderSrc === src')
    expect(section).toContain('failedSrc === src')
    expect(section).toContain('image.naturalWidth <= 1 && image.naturalHeight <= 1')
    expect(section).toContain('占位截图（无有效证据）')
    expect(section).toContain('twb-ui-design-shot-frame')
    expect(assetsView).toContain("import { EvidenceImage } from '../WorkUiDesignSection.js'")
    expect(assetsView).toContain('className="twb-studio-media-frame"')
    expect(assetsView).toContain('className="twb-studio-diff-frame"')
    expect(assetsView).toContain('{visualDiff && <div className="twb-studio-visual-diff">')
    expect(css).toContain('.twb-ui-design-shot-frame')
    expect(css).toContain('.twb-studio-media-frame')
    expect(css).toContain('.twb-studio-diff-frame')
    expect(css).toContain('aspect-ratio:')
    expect(css).toContain('object-fit: contain;')
  })
})
