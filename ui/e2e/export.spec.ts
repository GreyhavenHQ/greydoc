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

async function printedPage(page: Page, alias: string) {
  await page.addInitScript(() => {
    window.print = () => {
      ;(window as unknown as { printed: boolean }).printed = [...document.images].every((i) => i.complete && i.naturalWidth > 0)
    }
  })
  await page.goto(`/s/${alias}?export=pdf`)
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: boolean }).printed)).toBe(true)
}

async function pdfPageSize(page: Page): Promise<[number, number]> {
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
  const m = /MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(pdf)
  expect(m).not.toBeNull()
  return [Math.round(Number(m![1])), Math.round(Number(m![2]))]
}

test('print or save as PDF shows only the document, on the paper of the preference', async ({ page, request }) => {
  await request.patch('/api/me/prefs', { data: { paper_size: 'a4' } })
  const alias = await noteWith(page, (img) => sample(img) + '\n## Part\n\nMore.\n')
  await printedPage(page, alias)
  await page.emulateMedia({ media: 'print' })
  const doc = page.getByTestId('print-export')
  await expect(doc.locator('h1')).toBeVisible()
  await expect(doc.locator('.mermaid-block svg')).toBeVisible()
  await expect(doc.locator('a.header-anchor').first()).toBeHidden()
  await expect(page.getByTestId('print-hint')).toBeHidden()
  await expect(page.getByTestId('toc-sidebar')).toHaveCount(0)
  expect(await pdfPageSize(page)).toEqual([595, 842])

  await request.patch('/api/me/prefs', { data: { paper_size: 'letter' } })
  const letter = await page.context().newPage()
  await printedPage(letter, alias)
  expect(await pdfPageSize(letter)).toEqual([612, 792])
  await request.patch('/api/me/prefs', { data: { paper_size: '' } })
})

test('the print stylesheet hides the table of contents of the view page', async ({ page }) => {
  const alias = await noteWith(page, (img) => sample(img) + '\n## Part\n\n### Sub\n')
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.goto(`/s/${alias}`)
  await expect(page.getByTestId('toc-sidebar')).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('toc-sidebar')).toBeHidden()
})

async function docxParts(file: import('@playwright/test').Download) {
  const { unzipSync, strFromU8 } = await import('fflate')
  const zip = unzipSync(new Uint8Array(await fs.readFile((await file.path())!)))
  return { media: Object.keys(zip).filter((k) => k.startsWith('word/media/')), xml: strFromU8(zip['word/document.xml']) }
}

test('the Word download has the image, the diagram as a picture and the formula as an equation', async ({ page, request }) => {
  await request.patch('/api/me/prefs', { data: { paper_size: 'letter' } })
  const alias = await noteWith(page, (img) => sample(img) + '\n| a | b |\n|---|---|\n| 1 | 2 |\n')
  const file = await exported(page, alias, 'docx')
  expect(file.suggestedFilename()).toBe('export.docx')
  const { media, xml } = await docxParts(file)
  expect(media).toHaveLength(2)
  expect(xml).toContain('<w:pStyle w:val="Heading1"/>')
  expect(xml).toContain('<w:tbl>')
  expect(xml).toContain('<m:oMath>')
  expect(xml).toContain('<w:pgSz w:w="12240" w:h="15840"')
  await expect(page.getByTestId('export-status')).toHaveCount(0)
  await request.patch('/api/me/prefs', { data: { paper_size: '' } })
})

test('a guest with a view-only link downloads the Word file', async ({ browser }) => {
  const base = 'http://127.0.0.1:3996'
  const owner = await (await browser.newContext({ baseURL: base })).newPage()
  await owner.goto('http://127.0.0.1:3997/as/alice')
  await owner.goto('/auth/login?next=/')
  const alias = await noteWith(owner, sample)
  const { url } = await (await owner.request.post(`/api/notes/${alias}/share-links`, { data: { label: 'guest' } })).json()

  const guest = await (await browser.newContext({ baseURL: base })).newPage()
  const downloading = guest.waitForEvent('download')
  await guest.goto(new URL(url).pathname + '?export=docx')
  const { media, xml } = await docxParts(await downloading)
  expect(media).toHaveLength(2)
  expect(xml).toContain('Export')
})

test('the editor menu downloads and prints without leaving the editor', async ({ page }) => {
  const alias = await noteWith(page, sample)
  await page.addInitScript(() => {
    if (window !== window.top) {
      window.print = () => {
        ;(window.top as unknown as { printed: string }).printed = document.querySelector('style')!.textContent!.match(/@page\{size:[^;]+/)![0]
      }
    }
  })
  await page.goto('/n/' + alias)
  const url = page.url()
  for (const [item, name] of [['Download HTML', 'export.html'], ['Download Word (.docx)', 'export.docx']]) {
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: item }).click()
    expect((await downloading).suggestedFilename()).toBe(name)
  }
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Print or save as PDF' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed)).toMatch(/@page\{size:(A4|letter)/)
  expect(page.url()).toBe(url)
  expect(page.context().pages()).toHaveLength(1)
  await expect(page.getByTestId('editor')).toBeVisible()
})
