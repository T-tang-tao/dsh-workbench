import React, { useState } from 'react'
import { ArrowRight, Compass } from 'lucide-react'
import type { SectionId } from '../navigation.js'
import { lifecycleOf } from '../projections.js'
import { productDocsView } from '../store.js'
import type { ProductDocsView, RequirementRow } from '../../shared/api.js'
import { Badge, Card, Hint, type ModuleProps } from '../ui.js'

export type OnboardingRole = 'product' | 'test' | 'dev'
export type OnboardingStepState = 'done' | 'todo' | 'unknown'

export interface OnboardingStep {
  id: string
  label: string
  detail: string
  state: OnboardingStepState
  page: SectionId
}

export interface OnboardingInput {
  productDocs?: ProductDocsView
  requirements: readonly RequirementRow[]
  pendingFunctionalReviews: number
  functionalCases: number
  proposalCount: number
}

const ROLE_KEY = 'twb-onboarding-role'
const ROLES: readonly { id: OnboardingRole; label: string; description: string }[] = [
  { id: 'product', label: '我是产品', description: '先补模块产品文档，再写需求' },
  { id: 'test', label: '我是测试', description: '先核验文档与需求，再设计用例' },
  { id: 'dev', label: '我是开发', description: '从已启用需求进入方案与开发' },
]

function storedRole(): OnboardingRole | '' {
  try {
    const value = globalThis.localStorage?.getItem(ROLE_KEY)
    return value === 'product' || value === 'test' || value === 'dev' ? value : ''
  } catch {
    return ''
  }
}

function rememberRole(role: OnboardingRole): void {
  try { globalThis.localStorage?.setItem(ROLE_KEY, role) } catch { /* 本机偏好不可写时不影响页面 */ }
}

export function onboardingSteps(role: OnboardingRole, input: OnboardingInput): OnboardingStep[] {
  const docs = input.productDocs
  const available = !!docs?.available
  const missing = docs?.summary.missing ?? 0
  const reviewable = (docs?.summary.draft ?? 0) + (docs?.summary.stale ?? 0) + (docs?.summary.invalid ?? 0)
  const active = input.requirements.filter(row => lifecycleOf(row.status) === 'active').length
  const drafts = input.requirements.filter(row => lifecycleOf(row.status) === 'draft').length
  if (role === 'product') {
    return [
      {
        id: 'docs-coverage',
        label: '模块产品文档',
        detail: !available ? '产品文档状态待确认' : missing > 0 ? `还有 ${missing} 个已声明模块没有产品文档` : reviewable > 0 ? `${reviewable} 个模块的文档待评审或待同步` : '已声明模块都有可用产品文档',
        state: !available ? 'unknown' : missing > 0 || reviewable > 0 ? 'todo' : 'done',
        page: 'docs',
      },
      {
        id: 'requirements-draft',
        label: '需求草稿与基线',
        detail: drafts > 0 ? `有 ${drafts} 条草稿待处理` : active > 0 ? `已有 ${active} 条基线需求` : '还没有基线需求',
        state: drafts > 0 || active === 0 ? 'todo' : 'done',
        page: 'requirements',
      },
    ]
  }
  if (role === 'test') {
    return [
      {
        id: 'requirement-intake',
        label: '导入需求文档',
        detail: '产品给了整份需求文档时，先在需求页导入并让 Agent 转换需求候选与影响模块；转换结果确认前不落库。',
        state: 'todo',
        page: 'requirements',
      },
      {
        id: 'docs-verify',
        label: '梳理并核验模块产品文档',
        detail: !available ? '产品文档状态待确认' : missing > 0 ? `${missing} 个模块缺文档，先用「Agent 梳理产品」补齐` : '需要的模块已有产品文档',
        state: !available ? 'unknown' : missing > 0 ? 'todo' : 'done',
        page: 'docs',
      },
      {
        id: 'requirements-baseline',
        label: '确认需求基线',
        detail: active > 0 ? `${active} 条需求已进入基线` : '还没有 active 需求；文档 active 后再保存需求草稿',
        state: active > 0 ? 'done' : 'todo',
        page: 'requirements',
      },
      {
        id: 'functional-cases',
        label: '功能用例',
        detail: input.functionalCases === 0 ? '还没有功能用例，从文档条目设计' : input.pendingFunctionalReviews > 0 ? `${input.pendingFunctionalReviews} 条功能用例待评审` : '功能用例没有待评审项',
        state: input.functionalCases === 0 || input.pendingFunctionalReviews > 0 ? 'todo' : 'done',
        page: 'cases',
      },
      {
        id: 'execution',
        label: '测试执行',
        detail: '到测试执行页选择环境与范围；本次是否已有有效证据需现场核验',
        state: 'unknown',
        page: 'execution',
      },
    ]
  }
  return [
    {
      id: 'requirements-active',
      label: '已启用需求',
      detail: active > 0 ? `${active} 条需求可进入开发` : '还没有 active 需求，先完成需求评审',
      state: active > 0 ? 'done' : 'todo',
      page: 'requirements',
    },
    {
      id: 'proposal',
      label: '技术方案与开发任务',
      detail: input.proposalCount > 0 ? `已有 ${input.proposalCount} 份方案记录` : '还没有方案记录，可从已启用需求发起',
      state: input.proposalCount > 0 ? 'done' : 'todo',
      page: 'proposals',
    },
    {
      id: 'changes',
      label: '代码变更与交付',
      detail: '查看代码变更、影响分析与版本测试计划',
      state: 'unknown',
      page: 'changes',
    },
  ]
}

function toneOf(state: OnboardingStepState): 'green' | 'amber' | 'gray' {
  return state === 'done' ? 'green' : state === 'todo' ? 'amber' : 'gray'
}

/** 产品生命线里的接手向导：角色只存本机，步骤只读快照，不写资产。 */
export function ProjectOnboarding({ state, navigate }: Pick<ModuleProps, 'state' | 'navigate'>) {
  const [role, setRole] = useState<OnboardingRole | ''>(storedRole)
  const docs = productDocsView(state)
  const steps = role ? onboardingSteps(role, {
    productDocs: docs,
    requirements: state.assets?.requirements || [],
    pendingFunctionalReviews: state.assets?.summary.pendingReviews || 0,
    functionalCases: state.assets?.summary.functionalCases || 0,
    proposalCount: state.assets?.proposals.length || 0,
  }) : []
  return <Card label="接手向导" title="接手向导" icon={<Compass size={18} />} hint="选一个视角，按真实资产走第一步；角色只保存在本机。">
    <div className="twb-inline-actions" role="group" aria-label="选择接手视角">
      {ROLES.map(option => <button key={option.id} className={role === option.id ? 'twb-primary' : undefined} aria-pressed={role === option.id} title={option.description} onClick={() => { setRole(option.id); rememberRole(option.id) }}>{option.label}</button>)}
    </div>
    {!role
      ? <p className="twb-muted">先选择你的角色。产品先补文档，测试先核验文档与需求，开发从已启用需求开始。</p>
      : <div className="twb-stack">
        {steps.map((step, index) => <div className="twb-section-head" key={step.id}>
          <div><h3>{index + 1}. {step.label}</h3><p className="twb-muted">{step.detail}</p></div>
          <div className="twb-flags"><Badge tone={toneOf(step.state)}>{step.state === 'done' ? '已完成' : step.state === 'todo' ? '待处理' : '待确认'}</Badge><button className="twb-link" onClick={() => navigate(step.page)}>去处理<ArrowRight size={13} /></button></div>
        </div>)}
        <p className="twb-muted"><Hint text="向导只做导航与门槛提示，不代替需求、文档、用例页上的真实写入。" /></p>
      </div>}
  </Card>
}
