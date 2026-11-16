/**
 * 折叠常量集中在一处，避免每个面板各自拍数字。
 * 数值参考 DS-Bot `src/client/fold.js`：FOLD_AT{chars:1500,lines:25}、PREVIEW_LINES=10、PREVIEW_CHARS=600。
 */
export const FOLD_AT = { chars: 1500, lines: 25 } as const
export const PREVIEW_LINES = 10
export const PREVIEW_CHARS = 600
/** 「最近发生」最多合并几条：一行一条，不铺满首屏。 */
export const RECENT_MAX = 3

/** 摘要类文本统一截断，超出用省略号；空值给空串。 */
export function clip(text: string | undefined | null, chars = PREVIEW_CHARS): string {
  const value = (text ?? '').trim()
  if (!value) return ''
  return value.length > chars ? `${value.slice(0, chars).trimEnd()}…` : value
}

/** 是否需要「显示全部」开关。 */
export function isLong(text: string | undefined | null): boolean {
  return (text ?? '').trim().length > PREVIEW_CHARS
}
