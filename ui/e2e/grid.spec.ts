import { expect, test } from '@playwright/test'

// The grid is off until the user turns it on, and the layout is stored on the account. The e2e server has one
// local user, so each test puts both back.
test.beforeEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { grid_view: 'on' } })
})
test.afterEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { grid_view: '', list_view: '' } })
})

async function makeBox(page: import('@playwright/test').Page) {
  const id = Date.now().toString(36)
  const box = (await (await page.request.post('/api/folders', { data: { name: `Grid box ${id}` } })).json()).folder.id as string
  await page.request.post('/api/folders', { data: { name: `Grid sub ${id}`, parent: box } })
  const content = `---\ntags: [grid]\n---\n# Grid doc ${id}\n\nFirst paragraph of the card.\n\n![logo](/favicon.svg)\n`
  const alias = (await (await page.request.post('/api/notes', { data: { content } })).json()).alias as string
  await page.request.post('/api/move', { data: { notes: [alias], folders: [], to: box } })
  return { id, box, alias }
}

test('the grid shows folder tiles and document cards with a page preview, and is remembered', async ({ page }) => {
  const { id, box, alias } = await makeBox(page)
  await page.goto('/f/' + box)
  await expect(page.getByRole('radio', { name: 'List view' })).toHaveAttribute('data-state', 'on')
  await page.getByRole('radio', { name: 'Grid view' }).click()

  const grid = page.getByTestId('item-grid')
  await expect(grid.getByTestId('folder-list')).toContainText(`Grid sub ${id}`)
  const card = grid.getByTestId('note-list').locator('li', { hasText: `Grid doc ${id}` })
  const thumb = card.getByTestId('page-thumb')
  await expect(thumb.locator('h1')).toHaveText(`Grid doc ${id}`)
  await expect(thumb).toContainText('First paragraph of the card.')
  // No front matter and no images in the preview.
  await expect(thumb).not.toContainText('tags:')
  await expect(thumb.locator('img')).toHaveCount(0)

  // The choice is stored on the account, so it holds after a reload and on other pages.
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Grid view' })).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('item-grid')).toBeVisible()
  const me = await (await page.request.get('/api/me')).json()
  expect(me.prefs.list_view).toBe('grid')

  // A click on the card opens the document.
  await page.getByTestId('item-grid').getByTestId('note-list').locator('li', { hasText: `Grid doc ${id}` }).click()
  await expect(page).toHaveURL(new RegExp('/n/' + alias))
})

test('cards and tiles select, open their menu and switch back to the list', async ({ page }) => {
  const { id, box } = await makeBox(page)
  await page.goto('/f/' + box)
  await page.getByRole('radio', { name: 'Grid view' }).click()
  const grid = page.getByTestId('item-grid')
  const card = grid.getByTestId('note-list').locator('li', { hasText: `Grid doc ${id}` })
  const tile = grid.getByTestId('folder-list').locator('li', { hasText: `Grid sub ${id}` })

  await card.click({ button: 'right' })
  await expect(page.getByTestId('item-menu').getByRole('menuitem', { name: 'Duplicate' })).toBeVisible()
  await page.keyboard.press('Escape')
  await tile.click({ button: 'right' })
  await expect(page.getByTestId('item-menu').getByRole('menuitem', { name: 'Rename…' })).toBeVisible()
  await page.keyboard.press('Escape')

  await card.hover()
  await card.getByRole('checkbox', { name: `Select Grid doc ${id}` }).click()
  await tile.hover()
  await tile.getByRole('checkbox', { name: `Select Grid sub ${id}` }).click()
  await expect(page.getByTestId('selection-bar')).toContainText('2 selected')

  await page.getByRole('radio', { name: 'List view' }).click()
  await expect(page.getByTestId('item-grid')).toHaveCount(0)
  await expect(page.getByTestId('note-list').locator('li', { hasText: `Grid doc ${id}` })).toBeVisible()
})

test('the grid fits a narrow screen', async ({ page }) => {
  const { box } = await makeBox(page)
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto('/f/' + box)
  await page.getByRole('radio', { name: 'Grid view' }).click()
  await expect(page.getByTestId('item-grid')).toBeVisible()
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(400)
})
