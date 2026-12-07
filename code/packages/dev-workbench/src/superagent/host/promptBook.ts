import type { PromptSections, PromptVersionView } from '../shared/api.ts'
import type { Store } from './store.ts'

export const PROMPT_SECTIONS = ['communication', 'ticketScope', 'delivery'] as const

export const DEFAULT_SECTIONS: PromptSections = {
  communication: '只在人必须行动或结果可用时发消息；默认一句话说明做了什么、还缺什么；不要复述工具输出。',
  ticketScope: '只做本 Ticket 范围；越界请求写进 unresolved 并停下等人决定。',
  delivery: '开 PR 不等于完成；ready 汇报必须给每个验收项附可核查证据。',
}

const VERSIONS_KEY = 'prompt:versions'
const BUILTIN_KEY = 'prompt:builtin'
const MAX_VERSIONS = 20
const MAX_SECTION_CHARS = 4000

function now(): string { return new Date().toISOString() }

function clone(sections: PromptSections): PromptSections {
  return { ...sections }
}

function normalize(sections: PromptSections): PromptSections {
  const output = {} as PromptSections
  for (const key of PROMPT_SECTIONS) {
    const value = sections[key]
    if (typeof value !== 'string') throw new Error(`提示词段落 ${key} 必须是字符串`)
    if (value.length > MAX_SECTION_CHARS) throw new Error(`提示词段落 ${key} 超过 ${MAX_SECTION_CHARS} 字符`)
    output[key] = value
  }
  return output
}

/**
 * 团队提示词的不可变版本账本：保存生成新版本、旧版本只读；
 * 保存时声明 baseRevision，冲突直接拒绝并保留调用方草稿。
 * 首次保存会记录当前默认文本，默认值变化时可提示“默认已更新”。
 */
export class PromptBook {
  constructor(private readonly store: Store) {}

  private readVersions(): PromptVersionView[] {
    const raw = this.store.config(VERSIONS_KEY)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as PromptVersionView[]
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  private readBuiltin(): PromptSections | undefined {
    const raw = this.store.config(BUILTIN_KEY)
    if (!raw) return undefined
    try {
      return JSON.parse(raw) as PromptSections
    } catch {
      return undefined
    }
  }

  history(): PromptVersionView[] {
    return this.readVersions().map(item => ({ ...item, sections: clone(item.sections) }))
  }

  current(): PromptVersionView {
    const versions = this.readVersions()
    const latest = versions.at(-1)
    if (latest) return { ...latest, sections: clone(latest.sections) }
    return { revision: 0, sections: clone(DEFAULT_SECTIONS), createdAt: '', source: 'default' }
  }

  defaultChanged(): { changed: boolean; previous?: PromptSections } {
    const builtin = this.readBuiltin()
    if (!builtin) return { changed: false }
    const changed = JSON.stringify(builtin) !== JSON.stringify(DEFAULT_SECTIONS)
    return changed ? { changed, previous: clone(builtin) } : { changed: false }
  }

  async save(input: { baseRevision?: number; sections: PromptSections; source?: 'panel' | 'tool' }): Promise<PromptVersionView> {
    const sections = normalize(input.sections)
    const versions = this.readVersions()
    const current = this.current()
    if (input.baseRevision !== undefined && input.baseRevision !== current.revision) {
      throw new Error(`提示词已更新到 v${current.revision}，请基于最新版本重试`)
    }
    if (!this.readBuiltin()) {
      await this.store.putConfig(BUILTIN_KEY, JSON.stringify(DEFAULT_SECTIONS))
    }
    const version: PromptVersionView = {
      revision: current.revision + 1,
      sections,
      createdAt: now(),
      source: input.source ?? 'tool',
      baseRevision: current.revision,
    }
    const next = [...versions, version].slice(-MAX_VERSIONS)
    await this.store.putConfig(VERSIONS_KEY, JSON.stringify(next))
    return { ...version, sections: clone(version.sections) }
  }

  /** 正文与 revision 来自同一快照；全部为空时不注入规则。 */
  teamRulesSnapshot(): { text: string; revision: number } {
    const { sections, revision } = this.current()
    const lines = PROMPT_SECTIONS
      .filter(key => sections[key].trim().length > 0)
      .map(key => `- ${sections[key]}`)
    return { text: lines.length > 0 ? `团队规则：\n${lines.join('\n')}` : '', revision }
  }
}
