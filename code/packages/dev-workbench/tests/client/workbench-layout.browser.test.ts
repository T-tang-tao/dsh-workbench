import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const possibleBrowser = process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32'
  ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
  : '/usr/bin/chromium')
const browser = existsSync(possibleBrowser) ? possibleBrowser : undefined
if (process.env.DSH_LAYOUT_BROWSER && !browser) throw new Error('DSH_LAYOUT_BROWSER does not name an existing executable')
const renderFile = promisify(execFile)

it.skipIf(!browser)('keeps editor and horizontally scrollable lists inside a narrow host container', async () => {
  const task = process.env.DSH_TASK_ID || 'workbench-layout'
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(task)) throw new Error('Invalid DSH_TASK_ID')
  const scratch = join(root, '..', 'tmp', task, 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'layout-'))
  const css = await readFile(join(root, 'packages/dev-workbench/src/client/styles.css'), 'utf8')
  const table = '<div class="twb-table-scroll" tabindex="0"><table style="min-width:780px"><tr><th>资产</th><th>证据</th></tr></table></div>'
  const fixture = width => `
    <div class="twb-viewport" style="width:${width}px">
      <main class="twb twb-page"><div class="twb-shell">
        <section class="twb-env-layout"><aside class="twb-env-list">环境</aside><div class="twb-env-editor">HTTP</div></section>
        <section class="twb-editor-panel"><fieldset class="twb-editor-fields"><div class="twb-editor twb-editor-structured">
          <div class="twb-request-line"><select aria-label="请求方法"><option>GET</option></select><input aria-label="接口路径" value="/api/health" /></div>
        </div></fieldset></section>
        ${table}
        <form class="twb-work-plan-form"><fieldset class="twb-step-dependencies"><div class="twb-step-dependency-list">
          <label><input type="checkbox" /><span>1. 核对前置步骤</span></label>
        </div></fieldset></form>
      </div></main>
    </div>`
  const html = join(home, 'layout.html')
  await writeFile(html, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
    ${fixture(1024)}${fixture(480)}<pre id="layout-results"></pre>
    <script>
    const rows = [...document.querySelectorAll('.twb-page')].map(page => {
      const box = selector => page.querySelector(selector).getBoundingClientRect();
      const region = page.querySelector('.twb-table-scroll');
      const editor = box('.twb-editor-panel');
      const inputs = [...page.querySelectorAll('.twb-request-line :is(input, select)')];
      const tableFits = region.getBoundingClientRect().right <= page.getBoundingClientRect().right;
      return {
        environmentStacked: box('.twb-env-editor').top >= box('.twb-env-list').bottom,
        tableFits,
        tableScrolls: region.scrollWidth > region.clientWidth,
        editorContainsInputs: inputs.every(input => input.getBoundingClientRect().right <= editor.right),
        dependencyIsInline: getComputedStyle(page.querySelector('.twb-step-dependency-list label')).flexDirection === 'row'
          && box('.twb-step-dependency-list input').width < 30
      };
    });
    document.querySelector('#layout-results').textContent = JSON.stringify(rows);
    </script></body></html>`, 'utf8')
  const { stdout } = await renderFile(browser!, [
    '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
    '--no-first-run', '--window-size=1400,1000', '--user-data-dir=' + join(home, 'profile'),
    '--dump-dom', pathToFileURL(html).href,
  ], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true }).finally(() => rm(home, { recursive: true, force: true, maxRetries: 3 }))
  const result = stdout.match(/<pre id="layout-results">(.*?)<\/pre>/)?.[1]
  expect(result, 'Chromium should report the computed geometry').toBeTruthy()
  const [wide, narrow] = JSON.parse(result!)
  expect(wide.environmentStacked).toBe(false)
  expect(narrow).toEqual({
    environmentStacked: true, tableFits: true, tableScrolls: true, editorContainsInputs: true, dependencyIsInline: true,
  })
}, 25_000)
