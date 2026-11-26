import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs/promises'

const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function noteWith(page: Page, text: (img: string) => string): Promise<string> {
  const holder = (await (await page.request.post('/api/notes', { data: { content: '# Holder\n' } })).json()).alias
  const up = await page.request.post(`/api/notes/${holder}/media`, { multipart: { file: { name: 'pic.png', mimeType: 'image/png', buffer: tiny } } })
  expect(up.ok()).toBeTruthy()
  const resp = await page.request.post('/api/notes', { data: { content: text((await up.json()).url) } })
  expect(resp.status()).toBe(201)
  return (await resp.json()).alias
}

const sample = (img: string) => `# Export\n\n![pic](${img})\n\n\`\`\`mermaid\ngraph LR\nA-->B\n\`\`\`\n\nEnergy $E=mc^2$.\n`

async function exported(page: Page, alias: string, kind: string) {
  const downloading = page.waitForEvent('download')
  await page.goto(`/s/${alias}?export=${kind}`)
  return downloading
}

test('the HTML download is standalone and works offline', async ({ page, browser }) => {
  const alias = await noteWith(page, sample)
  const file = await exported(page, alias, 'html')
  expect(file.suggestedFilename()).toBe('export.html')
  const path = test.info().outputPath('export.html')
  await file.saveAs(path)
  const html = await fs.readFile(path, 'utf8')
  const article = html.slice(html.indexOf('<article'))
  expect(article).toContain('<svg')
  expect(article).not.toContain('mermaid-toolbar')
  expect(article).not.toContain('/uploads/')
  expect(html).not.toMatch(/<script/i)

  const ctx = await browser.newContext({ offline: true })
  const offline = await ctx.newPage()
  await offline.route(/^https?:/, (r) => r.abort())
  await offline.goto('file://' + path)
  await expect(offline.locator('article h1')).toHaveText('Export')
  await expect.poll(() => offline.locator('article img').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  await expect(offline.locator('article .katex')).toHaveCount(1)
  const loaded = (family: string) => offline.evaluate((f) => document.fonts.load(`16px ${f}`).then((l) => l.length), family)
  expect(await loaded('Aspekta')).toBeGreaterThan(0)
  expect(await loaded('KaTeX_Main')).toBeGreaterThan(0)
  await ctx.close()
})

test('the HTML download tells how many images it could not embed', async ({ page }) => {
  await page.route('https://images.invalid/**', (r) => r.abort())
  const alias = await noteWith(page, (img) => `# Mixed\n\n![a](${img})\n\n![b](https://images.invalid/b.png)\n`)
  const file = await exported(page, alias, 'html')
  const html = await fs.readFile((await file.path())!, 'utf8')
  expect(html).toContain('src="https://images.invalid/b.png"')
  await expect(page.getByTestId('export-status')).toHaveText(/links 1 image that it could not embed/)
})
