import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { minifyCssText, cssTextPlugin } from '../../../../scripts/css-text.mjs'

describe('browser stylesheet text delivery', () => {
  it('compresses CSS whitespace without changing selectors, custom properties or calc operators', async () => {
    const source = '/* ordinary comment */\n .parent > .child:hover {\n  --gap: 8px;\n  width: calc(100% - var(--gap));\n  color: var(--tone, red);\n }\n'
    const output = await minifyCssText(source)
    expect(output.code.length).toBeLessThan(source.length)
    expect(output.code).toContain('.parent>.child:hover{')
    expect(output.code).toContain('--gap: 8px')
    expect(output.code).toContain('calc(100% - var(--gap))')
    expect(output.code).toMatch(/var\(--tone, ?red\)/)
    expect(output.warnings).toEqual([])
  })
  it('keeps the actual stylesheet import as text with a smaller browser bundle', async () => {
    const path = new URL('../../src/client/styles.css', import.meta.url)
    const source = await readFile(path, 'utf8')
    const raw = await minifyCssText(source)
    expect(raw.code).toContain('.twb-page')
    expect(Buffer.byteLength(raw.code)).toBeLessThan(Buffer.byteLength(source) * .95)
    const bundled = await build({stdin:{contents:'import css from '+JSON.stringify(fileURLToPath(path))+';export default css',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',plugins:[cssTextPlugin()]})
    expect(bundled.outputFiles[0].text).toContain('.twb-page')
  })
})
