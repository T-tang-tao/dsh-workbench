import { describe, expect, it } from 'vitest'
import { narrowRemoteZod } from '../../../../scripts/remote-zod.mjs'

describe('browser generated Remote Zod tree shaking', () => {
  const generated = "import { z } from 'zod'\nconst TYPERT_REMOTE = createTypertRemoteInfo({methods:{fixture:()=>z.string(),label:'z.string'}}, z)\n\nexport default TYPERT_REMOTE\n"
  it('retains schema operations and strings, avoiding a namespace escape', () => {
    const output = narrowRemoteZod(generated)
    expect(output).toContain('import { strictObject as __typertZod_strictObject, string as __typertZod_string } from \'zod\'')
    expect(output).toContain("fixture:()=>__typertZod_string(),label:'z.string'")
    expect(output).toContain('{ strictObject: __typertZod_strictObject })')
  })
  it('fails closed when the generator invocation shape changes or the namespace escapes', () => {
    expect(() => narrowRemoteZod(generated.replace('}, z)', '}, otherRuntime)'))).toThrow(/generated Remote/)
    expect(() => narrowRemoteZod(generated.replace('()=>z.string()', '()=>z'))).toThrow(/Zod namespace/)
  })
})
