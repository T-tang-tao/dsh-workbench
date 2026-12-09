import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { TechnicalAuditScope } from '../shared/api.ts'

export const TECHNICAL_AUDIT = 'technical-audit'
export const AUDIT_READ = 'dsh_superagent_audit_read'
const MAX_FILE_BYTES = 64 * 1024

export function normalizeAuditScope(value: TechnicalAuditScope | undefined): TechnicalAuditScope {
  if (!value || !Array.isArray(value.paths) || value.paths.length < 1 || value.paths.length > 32
    || !Array.isArray(value.dimensions) || value.dimensions.length < 1 || value.dimensions.length > 8
    || !Number.isInteger(value.timeboxMinutes) || value.timeboxMinutes < 1 || value.timeboxMinutes > 120) {
    throw new Error('技术审计需要明确确认 1–32 个源文件、1–8 个审计维度和 1–120 分钟时间盒')
  }
  const paths = value.paths.map(path => {
    if (typeof path !== 'string' || path.length > 240 || path !== path.trim()
      || /[\\:\u0000-\u001f]/.test(path) || path.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part !== part.trim())) {
      throw new Error('审计文件必须使用不含隐藏、相对跳转或盘符片段的项目相对路径')
    }
    return path
  })
  const dimensions = value.dimensions.map(dimension => {
    if (typeof dimension !== 'string' || !dimension.trim() || dimension.length > 120 || /[\r\n]/.test(dimension)) {
      throw new Error('审计维度必须是非空单行文字')
    }
    return dimension.trim()
  })
  if (new Set(paths).size !== paths.length || new Set(dimensions).size !== dimensions.length) {
    throw new Error('审计文件或维度不能重复')
  }
  if ([...paths, ...dimensions].join('、').length > 2400) throw new Error('审计范围总文字超过 2400 字符，请拆分建单')
  return { paths, dimensions, timeboxMinutes: value.timeboxMinutes }
}

export async function readAuditSource(projectRoot: string, scope: TechnicalAuditScope, path: string) {
  if (!scope.paths.includes(path)) throw new Error('文件不在已确认的审计范围内')
  const root = await realpath(projectRoot)
  const candidate = resolve(root, path)
  const rel = relative(root, candidate)
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('审计文件必须在项目根目录内')
  }
  // Refuse symbolic links and directory/device/FIFO targets; the audit accepts only explicit source files.
  const info = await lstat(candidate)
  if (!info.isFile() || relative(candidate, await realpath(candidate)) !== '') {
    throw new Error('审计证据必须是普通文件，不能是符号链接')
  }
  if (info.size > MAX_FILE_BYTES) throw new Error('审计文件超过 64 KiB')
  const handle = await open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size > MAX_FILE_BYTES) {
      throw new Error('审计文件在读取前已变化或不再是普通文件')
    }
    const bytes = Buffer.alloc(MAX_FILE_BYTES + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > MAX_FILE_BYTES) throw new Error('审计文件超过 64 KiB')
    const data = bytes.subarray(0, length)
    if (data.includes(0)) throw new Error('审计仅支持 UTF-8 文本源文件')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    const digest = createHash('sha256').update(data).digest('hex')
    return { path, text, locator: `${path}@sha256:${digest}` }
  } finally {
    await handle.close()
  }
}
