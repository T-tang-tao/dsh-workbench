/**
 * 单插件合并后只发布一个 DSH 插件包：dsh-dev-workbench。
 * TestWorkbench 与 SuperAgent 是同一包内的内部业务模块。
 */
export const packages = [
  {
    dir: 'dev-workbench',
    name: 'dsh-dev-workbench',
    marker: '.twb-page',
    markers: ['.twb-page', '.sa-hub'],
    presets: [
      'preset-dev-workbench',
      'preset-requirement-engineer',
      'preset-project-init',
      'preset-development-engineer',
      'preset-workbench-orchestrator',
      'preset-requirement-reviewer',
      'preset-code-reviewer',
      'preset-uiux-design-engineer',
    ],
    skills: 15,
    runtime: true,
  },
]

/** 保留 --package=<dir> 兼容；仅接受单包目录。 */
export function selectedPackages(argv = process.argv.slice(2)) {
  const option = argv.find(value => value.startsWith('--package='))
  if (!option) return packages
  const dir = option.slice('--package='.length).trim()
  const found = packages.find(item => item.dir === dir)
  if (!found) throw new Error(`Unknown package: ${dir}`)
  return [found]
}
