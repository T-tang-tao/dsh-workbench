import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// 守护：`pnpm verify` 必须真的跑资产机检，而不是把规则留在 tools/ 里没人调。
// 这条测试读的是仓库根的 code/package.json —— 有人把 lint 从 verify 链里摘掉就会红。
const CODE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const packageJson = JSON.parse(readFileSync(`${CODE_ROOT}package.json`, 'utf8')) as {
  scripts: Record<string, string>
}

function script(name: string): string {
  const value = packageJson.scripts[name]
  expect(value, `package.json 缺少脚本 ${name}`).toBeTypeOf('string')
  return value as string
}

describe('verify chain runs the asset linters', () => {
  it('keeps both linters in the verify chain', () => {
    const verify = script('verify')
    expect(verify).toContain('pnpm check:scenarios')
    expect(script('check:scenarios')).toContain('tools/check-scenario-boundaries.mjs')
    expect(existsSync(`${CODE_ROOT}tools/check-scenario-boundaries.mjs`)).toBe(true)
    expect(verify).toContain('pnpm lint:content')
    expect(script('lint:content')).toContain('lint:requirements')
    expect(script('lint:content')).toContain('lint:product-docs')
  })

  it('points each lint script at an existing tool file', () => {
    for (const [name, tool] of [
      ['lint:requirements', 'lint-requirements.py'],
      ['lint:product-docs', 'lint-product-docs.py'],
    ] as const) {
      expect(script(name)).toContain(tool)
      expect(existsSync(`${CODE_ROOT}tools/${tool}`), `tools/${tool} 不存在`).toBe(true)
    }
  })

  it('keeps the requirements lint on the explicit allowlist instead of a blanket pass', () => {
    const lint = script('lint:requirements')
    expect(lint).toContain('--allow')
    const baseline = `${CODE_ROOT}tools/lint-baseline.json`
    expect(existsSync(baseline), 'tools/lint-baseline.json 不存在').toBe(true)
    const data = JSON.parse(readFileSync(baseline, 'utf8')) as { known?: unknown }
    expect(Array.isArray(data.known)).toBe(true)
    for (const entry of data.known as Array<Record<string, unknown>>) {
      // 每条已知待修都必须能定位（rule + match）并写清为什么还没修，否则就是在把清单当垃圾桶。
      expect(String(entry.rule ?? '').trim()).not.toBe('')
      expect(String(entry.match ?? '').trim()).not.toBe('')
      expect(String(entry.reason ?? '').trim()).not.toBe('')
    }
  })
})
