import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RequirementVersionDialogView } from '../../src/client/modules/RequirementVersionDialog.js'
import type { RequirementRow, RequirementVersion, RequirementVersionListResult } from '../../src/shared/api.js'

function requirement(overrides: Partial<RequirementRow> = {}): RequirementRow {
  return {
    id: 'REQ-1', title: '需求台账是真相源', description: '', module: '项目管理/需求管理', risk: 'high', status: 'draft',
    source: 'docs/功能模块/requirements.yaml', caseIds: [], acceptanceCriteria: [], ...overrides,
  }
}

function version(
  requirementVersionId: string,
  status: RequirementVersion['status'],
  overrides: Partial<RequirementVersion> = {},
): RequirementVersion {
  return {
    requirementVersionId,
    requirementId: 'REQ-1',
    content: {
      title: `标题 ${requirementVersionId}`,
      moduleId: '项目管理/需求管理',
      priority: 'P1',
      risk: 'high',
      source: 'docs/功能模块/requirements.yaml',
      description: `正文 ${requirementVersionId}`,
      acceptanceCriteria: [{ acId: `${requirementVersionId}-AC-1`, text: '可观测' }],
    },
    contentHash: `sha256:${requirementVersionId.toLowerCase()}`,
    contentHashFormat: 'requirement-content-v1',
    status,
    createdAt: '2026-11-10T00:00:00Z',
    createdBy: 'human:tester',
    sourceVersionId: null,
    legacyMigrationConfirmed: true,
    approvals: [],
    activation: null,
    ...overrides,
  }
}

function list(overrides: Partial<RequirementVersionListResult> = {}): RequirementVersionListResult {
  return {
    ok: true,
    action: 'list',
    requirementId: 'REQ-1',
    revision: 7,
    activeVersionId: 'RV-1',
    latestVersionId: 'RV-2',
    legacyUnversioned: false,
    versionUnconfirmed: false,
    versions: [version('RV-1', 'active'), version('RV-2', 'draft')],
    nextCursor: null,
    ...overrides,
  }
}

function render(overrides: Partial<React.ComponentProps<typeof RequirementVersionDialogView>> = {}): string {
  return renderToStaticMarkup(React.createElement(RequirementVersionDialogView, {
    requirementId: 'REQ-1',
    requirementTitle: '需求台账是真相源',
    list: list(),
    ...overrides,
  }))
}

describe('需求版本记录', () => {
  it('direct delivery trace is a read-only view without unrelated approval gates',()=>{
    const html=render({traceOnly:true,tracePanel:React.createElement('p',null,'Trace evidence'),docGate:{blocked:true,warning:false,reason:'Module docs missing'}})
    expect(html).toContain('交付追溯');expect(html).toContain('Trace evidence');expect(html).not.toContain('Module docs missing');expect(html).not.toContain('审核人')
  })

  it('同时标出 Active、Latest、Draft 与 Superseded', () => {
    const html = render({
      list: list({ versions: [
        version('RV-0', 'superseded'),
        version('RV-1', 'active'),
        version('RV-2', 'draft'),
      ] }),
    })
    expect(html).toContain('Active（当前基线）')
    expect(html).toContain('Latest（最新）')
    expect(html).toContain('Draft（待审批）')
    expect(html).toContain('Superseded（已被替代）')
    expect(html).toContain('RV-1')
    expect(html).toContain('RV-2')
  })

  it('历史缺失版本依据时明确显示版本未确认', () => {
    const html = render({
      list: list({ activeVersionId: null, latestVersionId: null, legacyUnversioned: true, versionUnconfirmed: true, versions: [] }),
    })
    expect(html).toContain('历史需求 · 版本未确认')
    expect(html).toContain('不得据此反推或伪造历史版本')
  })

  it('历史需求无版本时给出「完善此需求」的下一步出口', () => {
    const legacy = { activeVersionId: null, latestVersionId: null, legacyUnversioned: true, versionUnconfirmed: true, versions: [] }
    const withAction = render({ list: list(legacy), onRefine: () => {} })
    expect(withAction).toContain('完善此需求（生成可评审版本）')
    // 没有回调（只读场景）时不渲染死按钮。
    const withoutAction = render({ list: list(legacy) })
    expect(withoutAction).not.toContain('完善此需求（生成可评审版本）')
  })

  it('transport 成功但业务结果 ok=false 时显示错误码与消息', () => {
    const html = render({ list: { ok: false, action: 'list', errorCode: 'CAS_CONFLICT', errorMessage: 'revision 冲突：当前 8，请求 7' } })
    expect(html).toContain('CAS_CONFLICT')
    expect(html).toContain('revision 冲突：当前 8，请求 7')
    expect(html).not.toContain('版本记录加载中')
  })

  it('执行引用未知时 fail-closed，并展示阻断原因', () => {
    const html = render({
      preflight: {
        ok: false,
        action: 'activation-preflight',
        errorCode: 'EXECUTION_REFERENCE_UNKNOWN',
        errorMessage: '外部执行引用未知或仍然存在，拒绝启用',
      },
    })
    expect(html).toContain('EXECUTION_REFERENCE_UNKNOWN')
    expect(html).toContain('外部执行引用未知或仍然存在，拒绝启用')
    expect(html).toContain('启用按钮不可用')
  })

  it('提供「评审并启用」入口，但不把审批交给 Agent', () => {
    const html = render({ onApprove: async () => {}, onApproveAndActivate: async () => {} })
    const source = readFileSync(new URL('../../src/client/modules/RequirementVersionDialog.tsx', import.meta.url), 'utf8')
    expect(html).toContain('评审并启用')
    expect(html).not.toContain('交给 Agent 启用')
    expect(source).toContain('requirementVersionActivate(')
    expect(source).not.toContain('onAgent')
  })

  it('模块产品文档未进入基线时禁用「评审并启用」并给出文档入口', () => {
    const html = render({
      onApprove: async () => {},
      onApproveAndActivate: async () => {},
      onOpenDocs: () => {},
      docGate: { blocked: true, warning: false, reason: '该模块产品文档尚未进入基线（active），完成评审并发布后再启用需求。' },
    })
    expect(html).toContain('先完成模块产品文档')
    expect(html).toContain('尚未进入基线（active）')
    expect(html).toContain('打开产品文档')
    expect(html).toMatch(/<button[^>]*disabled[^>]*title="该模块产品文档尚未进入基线（active），完成评审并发布后再启用需求。"[^>]*>评审并启用/)
  })
})
