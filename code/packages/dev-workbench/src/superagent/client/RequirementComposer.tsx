import { dialogKeys, useDialogFocus } from '../../client/ui.js'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import type { SuperagentStore } from './store.ts'
import { sendToOrchestrator, type SuperagentServices } from './session.ts'

const INTENT_MIN = 10

const RISK_OPTIONS = [
  { value: 'low', label: '低 · 只改文档或局部代码' },
  { value: 'medium', label: '中 · 会影响一个模块的行为' },
  { value: 'high', label: '高 · 涉及权限、数据或跨模块' },
] as const

type Risk = typeof RISK_OPTIONS[number]['value']

/** One message the orchestrator can act on without asking the same questions again. */
export function requirementMessage(input: {
  moduleId: string
  intent: string
  acceptance: string
  risk: Risk
  source: string
  references: string[]
}): string {
  const lines = [
    '【需求草稿 · 来自 SuperAgent 工作台】',
    `目标模块：${input.moduleId.trim() || '未指定，请主控 Agent 判断'}`,
    `一句话需求：${input.intent.trim()}`,
    input.acceptance.trim() ? `验收标准：\n${input.acceptance.trim()}` : '验收标准：请主控 Agent 先给出建议，再交我确认',
    `风险级别：${RISK_OPTIONS.find(item => item.value === input.risk)?.label ?? input.risk}`,
    `来源依据：${input.source.trim() || '用户在 SuperAgent 工作台直接提交'}`,
  ]
  if (input.references.length > 0) lines.push(`引用上下文：\n${input.references.map(item => `- ${item}`).join('\n')}`)
  lines.push(
    '',
    '请主控 Agent 处理：先判断信息是否足够；足够就一次只问 1 个问题，并给 2–4 个可点选项（推荐项排第一），不要提需要打字作答的开放问题；逐题问完把需求草稿全文写在对话正文里，并在末尾写明「落库方式」（主控会话是只读的，不能调用 dsh_dev_requirement_create 等写工具，所以不要承诺通过后由你直接落库；可选：输出四份文件全文由我落盘，或建议我创建任务单交执行 Agent 写。输出功能用例 CSV 行时只写现有 12 列，评审状态/评审人/评审日期三列由工具自动追加，不要手写）；不要在对话里生成任务卡。若提交已确认的风险，使用结构化 workflowRisk；高风险小修或功能先明确解释为何需完整流程，确认计划后再建单。',
    '不要直接调用 dsh_superagent_submit，不要直接修改已 active 的需求正文。',
  )
  return lines.join('\n')
}

/** Modal used by the board's 「写需求」 entry; the orchestrator owns the next decision. */
export function RequirementComposer({ store, services, onClose, onSent }: {
  store: SuperagentStore
  services: SuperagentServices
  onClose: () => void
  onSent: () => void
}) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const [moduleId, setModuleId] = useState('')
  const [intent, setIntent] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [risk, setRisk] = useState<Risk>('medium')
  const [source, setSource] = useState('')
  const [refs, setRefs] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const dialog = useDialogFocus<HTMLElement>()

  useEffect(() => {
    void store.connect()
    void store.loadContext()
  }, [store])


  const contextItems = snap.contextItems ?? []
  const modules = Array.from(new Set(contextItems.map(item => item.moduleId).filter((id): id is string => Boolean(id))))
  const moduleOptions = Array.from(new Set([...modules, moduleId.trim()].filter(Boolean)))

  const references = contextItems
    .filter(item => refs.includes(`${item.kind}:${item.id}`))
    .map(item => `${item.kind} · ${item.id} · ${item.title}`)

  const valid = intent.trim().length >= INTENT_MIN
  const submit = async (): Promise<void> => {
    if (!valid || sending) return
    const projectId = snap.projectId
    if (!projectId) { setError('还没有选中项目'); return }
    setSending(true)
    setError('')
    try {
      await sendToOrchestrator(store, services, projectId, requirementMessage({
        moduleId, intent, acceptance, risk, source, references,
      }))
      onSent()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setSending(false)
    }
  }

  const toggleRef = (key: string): void => {
    setRefs(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key])
  }

  return (
    <div
      className="sa-modal-backdrop req"
      onMouseDown={event => { if (event.target === event.currentTarget && !sending) onClose() }}
    >
      <section ref={dialog} onKeyDown={dialogKeys(dialog, () => { if (!sending) onClose() })} className="sa-modal sa-req-form" role="dialog" aria-modal="true" aria-labelledby="sa-req-title">
        <header className="sa-modal-head">
          <div>
            <p className="sa-kicker">交给主控 Agent</p>
            <h2 id="sa-req-title">写一条需求</h2>
          </div>
          <button className="sa-icon-btn" onClick={onClose} disabled={sending} aria-label="关闭">×</button>
        </header>
        <p className="sa-modal-intro">先把需求说清楚。提交后消息会进入主控会话，由主控判断是直接建需求任务、先澄清，还是拆成多步。</p>

        <label className="sa-field">
          <span>目标模块</span>
          <input
            value={moduleId}
            onChange={event => setModuleId(event.target.value)}
            list="sa-module-options"
            placeholder="例如 智能任务编排；不确定就留空"
          />
          <datalist id="sa-module-options">
            {moduleOptions.map(item => <option key={item} value={item} />)}
          </datalist>
        </label>

        <label className="sa-field">
          <span>一句话需求 <em>至少 {INTENT_MIN} 字</em></span>
          <textarea
            data-dialog-initial-focus
            value={intent}
            onChange={event => setIntent(event.target.value)}
            rows={3}
            placeholder="要解决什么问题、给谁用、期望达到什么结果"
          />
          <small className={valid || !intent ? '' : 'bad'}>{intent.trim().length}/{INTENT_MIN} 字</small>
        </label>

        <label className="sa-field">
          <span>验收标准 <em>可选</em></span>
          <textarea
            value={acceptance}
            onChange={event => setAcceptance(event.target.value)}
            rows={2}
            placeholder="每条一行，写成可验证的结果；留空则由主控先给建议"
          />
        </label>

        <div className="sa-field-row">
          <label className="sa-field">
            <span>风险级别</span>
            <select value={risk} onChange={event => setRisk(event.target.value as Risk)}>
              {RISK_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="sa-field">
            <span>来源依据</span>
            <input value={source} onChange={event => setSource(event.target.value)} placeholder="用户反馈 / 会议 / 缺陷记录" />
          </label>
        </div>

        <fieldset className="sa-field sa-refs">
          <legend>引用上下文 <em>可选</em></legend>
          {snap.contextLoading && <p className="sa-muted">正在读取工作台资产…</p>}
          {snap.contextError && <p className="sa-app-error" role="alert">{snap.contextError}
            <button type="button" className="sa-btn" onClick={() => void store.loadContext(true)}>重新读取资产</button>
          </p>}
          {!snap.contextLoading && !snap.contextError && contextItems.length === 0 && <p className="sa-muted">当前项目没有可引用的需求或方案。</p>}
          {contextItems.slice(0, 12).map(item => {
            const key = `${item.kind}:${item.id}`
            return (
              <label key={key} className="sa-ref">
                <input type="checkbox" checked={refs.includes(key)} onChange={() => toggleRef(key)} />
                <span><strong>{item.title}</strong><em>{item.kind} · {item.id}{item.moduleId ? ` · ${item.moduleId}` : ''}</em></span>
              </label>
            )
          })}
        </fieldset>

        {error && <p className="sa-app-error">{error}</p>}
        <footer className="sa-modal-foot">
          <span className="sa-muted">上下文由主控 Agent 持有，任务也由它下发。</span>
          <button className="sa-btn" onClick={onClose} disabled={sending}>取消</button>
          <button className="sa-btn primary" onClick={() => void submit()} disabled={!valid || sending}>
            {sending ? '正在交给主控…' : '交给主控 Agent'}
          </button>
        </footer>
      </section>
    </div>
  )
}
