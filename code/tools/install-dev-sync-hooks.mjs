#!/usr/bin/env node
/**
 * 安装 dev 更新后的 test Profile 同步钩子。
 *
 * 写入 git 的 post-merge / post-checkout 钩子：
 * - 只在当前分支是 dev 时触发；
 * - 后台运行 `code/tools/sync-test-profile.mjs --from-hook`；
 * - 不阻塞 git 操作，不重复安装。
 *
 * 说明：钩子是本地文件，不提交进仓库；每台机器/每个 clone 需要执行一次
 * `pnpm hooks:install`。换 Node 路径或仓库路径后重新执行即可。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const script = path.join(repoRoot, 'code', 'tools', 'sync-test-profile.mjs')
const node = process.execPath

function git(args) {
  const result = execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  return String(result || '').trim()
}

const hooksPath = git(['rev-parse', '--git-path', 'hooks'])
const hooksDir = path.resolve(repoRoot, hooksPath)
fs.mkdirSync(hooksDir, { recursive: true })

const hookBody = `#!/bin/sh
# 自动生成：dev 分支更新后同步 test Profile；重新生成请执行 pnpm hooks:install。
repo="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -n "$repo" ] || exit 0
branch="$(git symbolic-ref --short HEAD 2>/dev/null)" || exit 0
[ "$branch" = "dev" ] || exit 0
log="$repo/tmp/dev-sync/logs/hook.log"
mkdir -p "$(dirname "$log")" 2>/dev/null || exit 0
if command -v nohup >/dev/null 2>&1; then
  nohup "${node}" "${script}" --from-hook >> "$log" 2>&1 &
else
  "${node}" "${script}" --from-hook >> "$log" 2>&1 &
fi
exit 0
`

const hooks = {
  'post-merge': hookBody,
  'post-checkout': hookBody,
}
for (const [name, body] of Object.entries(hooks)) {
  const target = path.join(hooksDir, name)
  fs.writeFileSync(target, body, 'utf8')
  fs.chmodSync(target, 0o755)
  console.log(`installed ${target}`)
}
console.log(`node=${node}`)
console.log(`repo=${repoRoot}`)
console.log('钩子只在 dev 分支触发；work 分支不会自动安装 test Profile。')
