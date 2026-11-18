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

/** 自托管布局：资产工作区根就是 <项目根>/workspace，登记的是工作区根本身。 */
async function selfHostedFixture(registryPath: string) {
  const root = await mkdtemp(join(tmpdir(), 'dev-workbench-selfhosted-'))
  roots.push(root)
  const assets = join(root, 'workspace')
  await mkdir(join(assets, 'test_data'), { recursive: true })
  await writeFile(join(assets, 'DEV_WORKSPACE.yaml'), `schema_version: 2\nprojects:\n  self:\n    path: ${registryPath}\n    enabled: true\n`)
  await writeFile(join(assets, 'TEST_PROJECT.yaml'), 'schema_version: 2\nproject:\n  id: self\n  root: ".."\noutput:\n  directory: reports\n')
  await writeFile(join(assets, 'test_data', 'env-test.yaml'), 'http:\n  base_url: http://localhost\n')
  return { assets, config: { workspaceRoot: assets, pythonExecutable: 'python', runtimeRoot: join(root, 'runtime') } }
}

it('accepts the canonical ./ registration written for a self-hosted project', async () => {
  const { config } = await selfHostedFixture('./')
  await expect(projectFingerprint(config, 'self')).resolves.toBeTruthy()
})

it('still reads a legacy bare . registration that YAML 1.1 cannot read as a string', async () => {
  // O8：写入侧已改成 `./`；历史清单里的裸 `.` 在 YAML 1.1 下解析成数字 NaN（1.2 下是 null），
  // 读取侧按工作区根兼容，否则旧登记会在取指纹/保存连接设置时突然变成「未登记」。
  const { assets, config } = await selfHostedFixture('./')
  await writeFile(join(assets, 'DEV_WORKSPACE.yaml'), 'schema_version: 2\nprojects:\n  self:\n    path: .\n    enabled: true\n')
  const legacy = await projectFingerprint(config, 'self')
  expect(await projectFingerprint(config, 'self')).toBe(legacy)
  // 确认兼容读取真的解析到工作区根：改动该目录下的项目文件必须让指纹变化。
  await writeFile(join(assets, 'test_data', 'env-test.yaml'), 'http:\n  base_url: http://changed\n')
  expect(await projectFingerprint(config, 'self')).not.toBe(legacy)
})

it('still rejects a registration entry without a path', async () => {
  const { assets, config } = await selfHostedFixture('./')
  await writeFile(join(assets, 'DEV_WORKSPACE.yaml'), 'schema_version: 2\nprojects:\n  self:\n    enabled: true\n')
  const error = await projectFingerprint(config, 'self').catch(failure => failure as Error)
  expect((error as Error).message).toMatch(/does not register project self/)
})
