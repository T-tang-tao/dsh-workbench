#!/usr/bin/env node
/**
 * 专用打包脚本：把当前 dev 最新代码打包、移除 test Profile 里的历史插件、
 * 安装最新包，并启动一个可通过局域网 IPv4 访问的实例。
 *
 * 用法（在 code/ 下）：
 *   pnpm dev:package              # 完整 verify + 打包 + 重装 + 启动
 *   pnpm dev:package:fast        # 跳过 verify（用于已验证过的重复安装）
 *   node tools/package-dev-to-test.mjs --host 192.168.1.9
 *   node tools/package-dev-to-test.mjs --skip-verify --allow-dirty
 *
 * 输出最后一行是访问地址，例如 http://192.168.1.9:3094/?token=...
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const codeRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const repoRoot = path.resolve(codeRoot, '..')
const syncScript = path.join(codeRoot, 'tools', 'sync-test-profile.mjs')
const stateFile = path.join(repoRoot, 'tmp', 'dev-sync', 'state.json')
const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const option = name => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : ''
}
const skipVerify = flag('skip-verify')
const allowDirty = flag('allow-dirty')

function fail(message) {
  console.error(`[dev-package] ${message}`)
  process.exit(1)
}

function isIpv4(value) {
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
    && value.split('.').every(part => Number(part) >= 0 && Number(part) <= 255)
}

function isPrivateIpv4(value) {
  const [a, b] = value.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

function pickIpv4() {
  const explicit = option('host').trim()
  if (explicit) {
    if (!isIpv4(explicit) || explicit.startsWith('127.') || explicit === '0.0.0.0') fail(`--host 需要本机具体 IPv4 地址：${explicit}`)
    return explicit
  }
  const candidates = []
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue
      if (address.address.startsWith('127.') || address.address === '0.0.0.0' || address.address.startsWith('169.254.')) continue
      candidates.push({ name, address: address.address, private: isPrivateIpv4(address.address) })
    }
  }
  const privateOnes = candidates.filter(candidate => candidate.private)
  const selected = privateOnes[0] || candidates[0]
  if (!selected) fail('找不到可用于局域网访问的 IPv4 地址；请用 --host 指定。')
  return selected.address
}

if (flag('help')) {
  console.log('用法：node tools/package-dev-to-test.mjs [--skip-verify] [--allow-dirty] [--host <本机IPv4>]')
  process.exit(0)
}
if (argv.includes('--host') && !option('host')) fail('--host 缺少地址')
if (!fs.existsSync(syncScript)) fail(`找不到同步脚本：${syncScript}`)

const host = pickIpv4()
const args = [syncScript, '--force', '--host', host]
if (skipVerify) args.push('--skip-verify')
if (allowDirty) {
  console.log('[dev-package] 警告：工作区存在未提交改动，按 --allow-dirty 继续。')
  args.push('--allow-dirty')
}

console.log(`[dev-package] 使用 IPv4 ${host}，开始同步 test Profile…`)
const result = spawnSync(process.execPath, args, { cwd: codeRoot, stdio: 'inherit' })
if (result.error) fail(String(result.error))
if (result.status !== 0) process.exit(result.status || 1)

let state
try {
  state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
} catch (error) {
  fail(`已安装，但读取同步状态失败：${String(error)}`)
}
console.log('')
console.log(`访问地址：${state.url}`)
console.log(`安装包：${state.packagePath}`)
console.log(`SHA256：${state.packageHash}`)
