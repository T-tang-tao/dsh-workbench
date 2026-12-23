import { expect, it, vi } from 'vitest'
import { buildCurrentSource, packCurrentSource } from '../../../../tools/pack-plugin.mjs'

it('runs the full client and host build before assembling the selected package', async () => {
  const actions: string[] = []
  const build = () => { actions.push('build') }
  const pack = async (target: { name: string }) => { actions.push('pack:' + target.name) }
  await packCurrentSource(build, pack)
  expect(actions).toEqual(['build', 'pack:dsh-dev-workbench'])
})

it('never packages stale artifacts if the full build fails', async () => {
  const pack = vi.fn()
  await expect(packCurrentSource(() => { throw new Error('build failed') }, pack)).rejects.toThrow('build failed')
  expect(pack).not.toHaveBeenCalled()
  const run = vi.fn().mockReturnValue({ status: 1 })
  expect(() => buildCurrentSource(run)).toThrow(/Full build before packaging failed/)
  expect(run.mock.calls[0][1].join(' ')).toContain('scripts')
  expect(run.mock.calls[0][1]).not.toContain('--typecheck')
})
