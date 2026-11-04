import { spawnSync } from 'node:child_process'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveTaskTemp } from './task-temp.mjs'
import { selectedPackages } from './packages.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const taskTemp = resolveTaskTemp(root)
const targets = selectedPackages()

async function pack(target) {
  const output = resolve(taskTemp.directory, 'artifacts', `${target.name}.tgz`)
  const packageRoot = resolve(root, 'packages', target.dir)
  const staging = resolve(taskTemp.directory, 'scratch', `pack-${target.dir}-${process.pid}`)
  await mkdir(dirname(output), { recursive: true })
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true })
  await rm(output, { force: true })
  try {
    const packArgs = ['pack', '--pack-gzip-level', '9', '--pack-destination', staging]
    const result = process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', [
          '/d',
          '/c',
          `pnpm.cmd pack --pack-gzip-level 9 --pack-destination "${staging}"`,
        ], { cwd: packageRoot, stdio: 'inherit', windowsVerbatimArguments: true })
      : spawnSync('pnpm', packArgs, { cwd: packageRoot, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)

    const archives = (await readdir(staging)).filter(file => file.endsWith('.tgz'))
    if (archives.length !== 1) throw new Error(`Expected one package archive for ${target.name}, found ${archives.length}`)
    await rename(join(staging, archives[0]), output)
    console.log(`package ${target.name}: ${relative(root, output)}`)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

for (const target of targets) await pack(target)
