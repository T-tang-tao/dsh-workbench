import { readdir, readFile, access } from 'node:fs/promises'
import { resolve, dirname, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = fileURLToPath(new URL('../', import.meta.url))
// prompt-packs 是运行时提示词正文，不是文档；不加 frontmatter，也不参与链接检查。
const skip = new Set(['node_modules', '__pycache__', '.pytest_cache', '.venv', 'lib', 'artifacts', '.git', 'dist', 'prompt-packs'])
async function* walk(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue
    const full = resolve(path, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else yield full
  }
}
const problems = []
let documents = 0, links = 0, javascript = 0
for await (const file of walk(root)) {
  if (extname(file) === '.md') {
    documents++
    const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
    const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    if (!frontmatter || !/^title:/m.test(frontmatter[1])) problems.push(`${relative(root, file)}: missing title frontmatter`)
    if (file.endsWith('SKILL.md') && (!frontmatter || !/^name:/m.test(frontmatter[1]) || !/^description:/m.test(frontmatter[1]))) problems.push(`${relative(root, file)}: missing skill metadata`)
    // 代码块与行内代码里的 `](…)` 不是链接（例如正则 `^[a-z](?:[a-z0-9_]-?)*$`），先剔除再扫
    const prose = text.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '')
    for (const match of prose.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1].replace(/^<|>$/g, '').split('#')[0]
      if (!target || /^(https?:|mailto:|app:|codex:|data:)/i.test(target)) continue
      links++
      if (/^[A-Za-z]:[\\/]|^file:|^\//.test(target)) problems.push(`${relative(root, file)}: absolute document link`)
      else await access(resolve(dirname(file), decodeURIComponent(target))).catch(() => problems.push(`${relative(root, file)}: missing relative link ${target}`))
    }
  }
  if (['.js', '.mjs', '.cjs'].includes(extname(file))) {
    javascript++
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
    if (result.status !== 0) problems.push(`${relative(root, file)}: ${result.stderr.trim()}`)
  }
}
console.log(`content: ${documents} documents, ${links} relative links, ${javascript} JS files; ${problems.length} errors`)
problems.forEach(value => console.error(value))
process.exitCode = problems.length ? 1 : 0
