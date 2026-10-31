import type { Context } from '@deepseek-ai/cordis'

/** 工作区注册表把归档集合暴露成运行时 getter，服务契约里没有对应的读方法。 */
interface ArchiveSource { readonly archivedSessionIds?: readonly string[] }

/**
 * 宿主工作区的归档会话集合：唯一可信的归档真源（跨重启持久）。
 * 读不到时按「没有归档」处理——宁可多显示一条记录，也不因读取失败隐藏记录。
 */
export function archivedSessionIds(ctx: Context): ReadonlySet<string> {
  try {
    const source = ctx.get('workspaceRegistry') as ArchiveSource | undefined
    return new Set(source?.archivedSessionIds ?? [])
  } catch { return new Set() }
}
