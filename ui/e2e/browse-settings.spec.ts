import { expect, test } from '@playwright/test'

// These switches change the account of the one local user, so each test turns them off again.
test.afterEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: '', grid_view: '', list_view: '' } })
})

test('the document tree and the grid view are off until they are turned on in Settings', async ({ page }) => {
  const alias = (await (await page.request.post('/api/notes', { data: { content: '# Tree in the editor\n' } })).json()).alias
  await page.goto('/')
  await expect(page.getByRole('tab', { name: 'Documents', exact: true })).toBeVisible()
  await expect(page.getByTestId('doc-sidebar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Toggle the document tree/ })).toHaveCount(0)
  await expect(page.getByTestId('layout-toggle')).toHaveCount(0)

  await page.goto('/settings')
  const card = page.getByTestId('document-prefs')
  const tree = card.getByRole('switch', { name: /Document tree/ })
  const grid = card.getByRole('switch', { name: /Grid view/ })
  await expect(tree).toHaveAttribute('aria-checked', 'false')
  await expect(grid).toHaveAttribute('aria-checked', 'false')
  await tree.click()
  await grid.click()
  await expect(tree).toHaveAttribute('aria-checked', 'true')
  await expect(grid).toHaveAttribute('aria-checked', 'true')

  await page.goto('/')
  await expect(page.getByTestId('doc-sidebar')).toBeVisible()
  await page.getByRole('radio', { name: 'Grid view' }).click()
  await expect(page.getByTestId('item-grid')).toBeVisible()

  // The editor shows the tree too.
  await page.goto('/n/' + alias)
  await expect(page.getByTestId('doc-sidebar')).toBeVisible()

  // Turning the grid off brings the list back, even with grid chosen as the layout.
  await page.goto('/settings')
  await page.getByTestId('document-prefs').getByRole('switch', { name: /Grid view/ }).click()
  await page.getByTestId('document-prefs').getByRole('switch', { name: /Document tree/ }).click()
  await expect(page.getByTestId('document-prefs').getByRole('switch', { name: /Grid view/ })).toHaveAttribute('aria-checked', 'false')
  await page.goto('/')
  await expect(page.getByTestId('layout-toggle')).toHaveCount(0)
  await expect(page.getByTestId('item-grid')).toHaveCount(0)
  await expect(page.getByTestId('doc-sidebar')).toHaveCount(0)
  await page.goto('/n/' + alias)
  await expect(page.getByTestId('note-title')).toHaveText('Tree in the editor')
  await expect(page.getByTestId('doc-sidebar')).toHaveCount(0)
})
