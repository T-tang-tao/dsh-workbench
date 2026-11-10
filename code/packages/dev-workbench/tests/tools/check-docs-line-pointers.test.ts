import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// check-docs 的文档规则：脚本按自身位置推 repo 根，所以这里搭一个假仓，
// 把真脚本原样拷进 <fake>/code/tools/ 再跑，测的是产物而不是复制出来的实现。
const TOOLS = fileURLToPath(new URL('../../../../tools/', import.meta.url))

type Docs = { code?: Record<string, string>; workspace?: Record<string, string> }

function fakeRepo(docs: Docs): string {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'))
  mkdirSync(join(root, 'code', 'tools'), { recursive: true })
  cpSync(join(TOOLS, 'check-docs.mjs'), join(root, 'code', 'tools', 'check-docs.mjs'))
  for (const [base, files] of [
    ['code/docs', docs.code ?? {}],
    ['workspace/docs', docs.workspace ?? {}],
  ] as const) {
    for (const [name, text] of Object.entries(files)) {
      const path = join(root, base, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text, 'utf8')
    }
  }
  return root
}

function run(root: string): { status: number | null; stderr: string; stdout: string } {
  const result = spawnSync(process.execPath, [join(root, 'code', 'tools', 'check-docs.mjs')], { encoding: 'utf8' })
  return { status: result.status, stderr: result.stderr, stdout: result.stdout }
}

const MAP = '# 文档地图\n\n导航用。\n'

describe('check-docs: 引用代码不写行号（code/docs）', () => {
  it('带文件:行号的文档被报 error', () => {
    const root = fakeRepo({
      code: {
        'README.md': MAP,
        'modules/网关.md': '写协议实现在 index.ts:515 的 assets 入口。\n',
      },
    })

    const { status, stderr } = run(root)

    expect(status).toBe(1)
    expect(stderr).toContain('文档引用带行号')
    expect(stderr).toContain('code/docs/modules/网关.md:1')
    expect(stderr).toContain('index.ts:515')
  })

  it('archive 下的历史文档不参与检查', () => {
    const root = fakeRepo({
      code: {
        'README.md': MAP,
        'modules/网关.md': '只看文件与符号，不写行号。\n',
        'archive/2026-10-01-旧稿.md': '当时写着 ledger_io.py:17 的位置。\n',
      },
    })

    const { status, stderr } = run(root)

    expect(stderr).not.toContain('文档引用带行号')
    expect(status).toBe(0)
  })
})

describe('check-docs: 引用代码不写行号（workspace/docs）', () => {
  it('需求正文里带文件:行号同样报 error', () => {
    const root = fakeRepo({
      code: { 'README.md': MAP },
      workspace: { '功能模块/网关/README.md': '沿用 ledger_io.py:17 的写法。\n' },
    })

    const { status, stderr } = run(root)

    expect(status).toBe(1)
    expect(stderr).toContain('文档引用带行号')
    expect(stderr).toContain('workspace/docs/功能模块/网关/README.md:1')
  })

  it('workspace/docs/archive 下的文档同样豁免（现在是空转，将来建了目录自动生效）', () => {
    const root = fakeRepo({
      code: { 'README.md': MAP },
      workspace: {
        '指南/README.md': '只看文件与符号。\n',
        'archive/2026-10-01-旧稿.md': '当时写着 ledger_io.py:17。\n',
      },
    })

    const { status, stderr } = run(root)

    expect(stderr).not.toContain('文档引用带行号')
    expect(status).toBe(0)
  })

  it('稳定标识不误伤：DEV_WORKBENCH-PM-009 / R12 / AC-003 / R5 都不命中', () => {
    const root = fakeRepo({
      code: { 'README.md': MAP },
      workspace: {
        '指南/README.md': [
          '关联 DEV_WORKBENCH-PM-009，机检 R12 与 R5，验收 DEV_WORKBENCH-PM-009-AC-003。',
          '口径见 requirements.yaml 与 product_docs.py，不写行号。',
          '比例 3:1、时间 10:30、端口 127.0.0.1:8080 都不该命中。',
          '',
        ].join('\n'),
      },
    })

    const { status, stderr } = run(root)

    expect(stderr).not.toContain('文档引用带行号')
    expect(status).toBe(0)
  })
})

describe('check-docs: 文件以换行结尾', () => {
  it('code/docs 与 workspace/docs 的活文档缺末尾换行都报 error', () => {
    const root = fakeRepo({
      code: { 'README.md': MAP, 'modules/无换行.md': '正文没有末尾换行' },
      workspace: { '功能模块/网关/README.md': '正文也没有末尾换行' },
    })

    const { status, stderr } = run(root)

    expect(status).toBe(1)
    expect(stderr).toContain('code/docs/modules/无换行.md')
    expect(stderr).toContain('workspace/docs/功能模块/网关/README.md')
    expect(stderr).toContain('末尾缺少换行')
  })

  it('archive 下的历史文档不查换行', () => {
    const root = fakeRepo({
      code: { 'README.md': MAP, 'archive/旧稿.md': '旧稿没有末尾换行' },
    })

    const { status, stderr } = run(root)

    expect(stderr).not.toContain('末尾缺少换行')
    expect(status).toBe(0)
  })
})

describe('check-docs: 行数口径', () => {
  it('文件末尾的换行不额外算一行', () => {
    const root = fakeRepo({ code: { 'README.md': 'a\nb\nc\n' } })

    const { status, stdout } = run(root)

    expect(status).toBe(0)
    expect(stdout).toContain('code/docs 1 文件/3 行')
  })
})
