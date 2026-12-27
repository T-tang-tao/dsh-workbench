export const DEFAULT_BOOTSTRAP_TIMEOUT_MS = 900_000
export const MIN_BOOTSTRAP_TIMEOUT_MS = 30_000
export const MAX_BOOTSTRAP_TIMEOUT_MS = 1_800_000

export function parseBootstrapTimeout(argv = []) {
  let raw
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--bootstrap-timeout') {
      if (raw !== undefined) throw new Error('--bootstrap-timeout 重复指定')
      const next = argv[index + 1]
      if (next === undefined || next.startsWith('--')) throw new Error('--bootstrap-timeout 缺少参数')
      raw = next
      index += 1
    } else if (typeof token === 'string' && token.startsWith('--bootstrap-timeout=')) {
      throw new Error('--bootstrap-timeout 请使用空格分隔毫秒值')
    }
  }
  if (raw === undefined) return DEFAULT_BOOTSTRAP_TIMEOUT_MS
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new Error(`--bootstrap-timeout 必须为正整数毫秒值：${raw}`)
  }
  const timeout = Number(raw)
  if (!Number.isSafeInteger(timeout) || timeout < MIN_BOOTSTRAP_TIMEOUT_MS || timeout > MAX_BOOTSTRAP_TIMEOUT_MS) {
    throw new Error(`--bootstrap-timeout 超出允许范围（${MIN_BOOTSTRAP_TIMEOUT_MS}..${MAX_BOOTSTRAP_TIMEOUT_MS} ms）：${raw}`)
  }
  return timeout
}
