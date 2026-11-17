import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { apply } from '../../src/host/index.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('预设工具暴露（P1 回归）', () => {
  it('四个 Workbench 预设都挂 toolsOnly 入口，project-init 可拿到 dev 工具', async () => {
    const patch = await readFile(join(packageRoot, 'cordis.patch.yml'), 'utf8')
    for (const preset of ['preset-project-init', 'preset-requirement-engineer', 'preset-development-engineer', 'preset-dev-workbench']) {
      const start = patch.indexOf(`- id: ${preset}`)
      expect(start, preset).toBeGreaterThanOrEqual(0)
      const next = patch.indexOf('\n    - id: preset-', start + 1)
      const block = patch.slice(start, next < 0 ? undefined : next)
      expect(block, preset).toContain('id: workbench-tools')
      expect(block, preset).toContain('name: dsh-dev-workbench')
      expect(block, preset).toContain('toolsOnly: true')
    }
  })

  it('toolsOnly 缺少宿主服务时 fail-fast，不静默启动半套工具', () => {
    const ctx = { get: () => undefined, effect: () => {}, plugin: () => {} }
    expect(() => apply(ctx as never, { toolsOnly: true } as never)).toThrow(/testWorkbench/)
  })
})