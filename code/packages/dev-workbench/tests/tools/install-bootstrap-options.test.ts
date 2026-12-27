import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseBootstrapTimeout } from '../../../../tools/install-bootstrap-options.mjs'

it('allows a bounded cold-cache bootstrap without changing installation or runtime gates', () => {
  expect(parseBootstrapTimeout([])).toBe(900_000)
  expect(parseBootstrapTimeout(['--bootstrap-timeout', '600000'])).toBe(600_000)
  for (const args of [
    ['--bootstrap-timeout'], ['--bootstrap-timeout', '--keep'],
    ['--bootstrap-timeout', '0'], ['--bootstrap-timeout', '1000'],
    ['--bootstrap-timeout', '1800001'], ['--bootstrap-timeout', 'NaN'],
    ['--bootstrap-timeout', '300000.5'], ['--bootstrap-timeout', '3e5'],
    ['--bootstrap-timeout', '300000', '--bootstrap-timeout', '900000'],
  ]) expect(() => parseBootstrapTimeout(args)).toThrow()
  const source = readFileSync(new URL('../../../../tools/install-smoke.mjs', import.meta.url), 'utf8')
  expect(source).toContain('parseBootstrapTimeout(argv)')
  expect(source).toMatch(/timeout:\s*bootstrapTimeout/)
  expect(source).toContain('--bootstrap-timeout')
})
