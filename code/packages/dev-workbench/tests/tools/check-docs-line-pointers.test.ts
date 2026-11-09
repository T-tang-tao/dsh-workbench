import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// check-docs 的「文档不写行号」检查：脚本按自身位置推 repo 根，所以这里搭一个假仓，
// 把真脚本原样拷进 <fake>/code/tools/ 再跑，测的是产物而不是复制出来的实现。
const TOOLS = fileURLToPath(new URL('../../../../tools/', import.meta.url))

function fakeRepo(docs: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'))
  mkdirSync(join(root, 'code', 'tools'), { recursive: true })
  cpSync(join(TOOLS, 'check-docs.mjs'), join(root, 'code', 'tools', 'check-docs.mjs'))
  for (const [name, text] of Object.entries(docs)) {
    const path = join(root, 'code', 'docs', name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text, 'utf8')
  }
  return root
}

function run(root: string): { status: number | null; stderr: string; stdout: string } {
  const result = spawnSync(process.execPath, [join(root, 'code', 'tools', 'check-docs.mjs')], { encoding: 'utf8' })
  return { status: result.status, stderr: result.stderr, stdout: result.stdout }
}

const MAP = '# 文档地图\n\n导航用。\n'

describe('check-docs: 引用代码不写行号', () => {
  it('带文件:行号的文档被报 error', () => {
    const root = fakeRepo({
      'README.md': MAP,
      'modules/网关.md': '写协议实现在 index.ts:515 的 assets 入口。\n',
    })

    const { status, stderr } = run(root)

    expect(status).toBe(1)
    expect(stderr).toContain('文档引用带行号')
    expect(stderr).toContain('code/docs/modules/网关.md:1')
    expect(stderr).toContain('index.ts:515')
  })

  it('archive 下的历史文档不参与检查', () => {
    const root = fakeRepo({
      'README.md': MAP,
      'modules/网关.md': '只看文件与符号，不写行号。\n',
      'archive/2026-10-01-旧稿.md': '当时写着 ledger_io.py:17 的位置。\n',
    })

    const { status, stderr } = run(root)

    expect(stderr).not.toContain('文档引用带行号')
    expect(status).toBe(0)
  })
})
