/**
 * 本仓库同时构建两个 DSH 插件包：开发工作台与伴生 SuperAgent 编排插件。
 * 构建、打包与校验脚本共用此清单，避免在脚本里写死单个包。
 */
export const packages = [
  {
    dir: 'dev-workbench',
    name: 'dsh-dev-workbench',
    marker: '.twb-page',
    presets: [
      'preset-dev-workbench',
      'preset-requirement-engineer',
      'preset-project-init',
      'preset-development-engineer',
    ],
    skills: 11,
    runtime: true,
  },
  {
    dir: 'superagent',
    name: 'dsh-workbench-superagent',
    marker: '.sa-hub',
    presets: ['preset-workbench-orchestrator'],
    skills: 0,
    runtime: false,
  },
]

/** `--package=<dir>` 只处理一个包；缺省处理全部。 */
export function selectedPackages(argv = process.argv.slice(2)) {
  const option = argv.find(value => value.startsWith('--package='))
  if (!option) return packages
  const dir = option.slice('--package='.length).trim()
  const found = packages.find(item => item.dir === dir)
  if (!found) throw new Error(`Unknown package: ${dir}`)
  return [found]
}
