async page => {
  const root = page.url().split('?')[0].split('#')[0].replace(/[^/]*$/, '')
  const results = [], errors = []
  const logError = error => errors.push(error.message)
  page.on('pageerror', logError)
  try {
    const { pages } = await (await page.request.get(root + 'inventory.json')).json()
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 900 })
      for (const { id } of pages) {
        await page.goto(root + 'surface.html?route=' + id + '#' + id)
        await page.waitForFunction(() => document.querySelector('#surface')?.innerText.trim(),
          null, { timeout: 3000 }).catch(() => {})
        await page.evaluate(() => document.fonts.ready.then(() => true))
        await page.keyboard.press('Tab')
        const state = await page.evaluate(() => ({
          active: document.activeElement.tagName,
          section: document.querySelector('[data-twb-section]')?.dataset.twbSection
            ?? (document.querySelector('.sa-hub') ? 'superagent' : null),
          overflow: document.documentElement.scrollWidth - innerWidth,
          failed: !!document.querySelector('[data-twb-render-error]') || !document.body.innerText.trim() || /is not a function|原型载入失败|undefined|NaN/.test(document.body.innerText),
          heading: document.querySelector('h1,h2')?.innerText,
        }))
        await page.screenshot({ path: 'output/playwright/' + width + '-' + id + '.png' })
        results.push({ id, width, ...state, errors: errors.splice(0) })
      }
    }
  } finally {
    page.off('pageerror', logError)
  }
  const bad = results.filter(row => row.id !== row.section || row.failed || row.overflow || row.errors.length || row.active === 'BODY')
  if (bad.length) throw new Error(JSON.stringify(bad))
  return results
}
