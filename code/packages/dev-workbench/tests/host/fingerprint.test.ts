import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { projectFingerprint } from '../../src/host/fingerprint.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dev-workbench-fingerprint-'))
  roots.push(root)
  const project = join(root, 'custom project')
  await mkdir(join(project, 'testcases', 'common'), { recursive: true })
  await mkdir(join(project, 'test_data'), { recursive: true })
  await writeFile(join(root, 'DEV_WORKSPACE.yaml'), 'schema_version: 2\nprojects:\n  demo: custom project\n')
  await writeFile(join(project, 'TEST_PROJECT.yaml'), 'schema_version: 2\nproject:\n  id: demo\noutput:\n  directory: results\n')
  await writeFile(join(project, 'test_data', 'env-mock.yaml'), 'http:\n  base_url: http://localhost\n')
  await writeFile(join(project, 'testcases', 'test_demo.py'), 'def test_demo(): pass\n')
  return { root, project, config: { workspaceRoot: root, pythonExecutable: 'python', runtimeRoot: join(root, 'runtime') } }
}

it('fingerprints custom workspace mappings, environment, support and dependencies', async () => {
  const { config, project } = await fixture()
  const first = await projectFingerprint(config, 'demo')
  expect(await projectFingerprint(config, 'demo')).toBe(first)
  await writeFile(join(project, 'testcases', 'common', 'helper.py'), 'VALUE = 1\n')
  const support = await projectFingerprint(config, 'demo')
  expect(support).not.toBe(first)
  await writeFile(join(project, 'test_data', 'env-mock.yaml'), 'http:\n  base_url: http://changed\n')
  const environment = await projectFingerprint(config, 'demo')
  expect(environment).not.toBe(support)
  await writeFile(join(project, 'requirements.txt'), 'pytest==9.1.1\n')
  const dependency = await projectFingerprint(config, 'demo')
  expect(dependency).not.toBe(environment)
  await writeFile(join(project, 'long.flag'), '')
  expect(await projectFingerprint(config, 'demo')).not.toBe(dependency)
  expect(await projectFingerprint({ ...config, pythonExecutable: 'other-python' }, 'demo')).not.toBe(await projectFingerprint(config, 'demo'))
})

it('does not expose YAML parser source excerpts containing project secrets', async () => {
  const { config, project } = await fixture()
  await writeFile(join(project, 'TEST_PROJECT.yaml'), 'source: [private-token-do-not-display\n')
  const error = await projectFingerprint(config, 'demo').catch(failure => failure as Error)
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toMatch(/YAML document is invalid/)
  expect((error as Error).message).not.toContain('private-token-do-not-display')
})

it('does not invalidate for reports, managed logs or generated caches', async () => {
  const { config, project } = await fixture()
  const first = await projectFingerprint(config, 'demo')
  for (const directory of ['results/run-1', '.dev-workbench/logs', '.venv/lib', 'testcases/__pycache__']) {
    await mkdir(join(project, directory), { recursive: true })
    await writeFile(join(project, directory, 'generated.json'), '{"generated":true}')
  }
  expect(await projectFingerprint(config, 'demo')).toBe(first)
})
