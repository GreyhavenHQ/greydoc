import { expect, test, type Page } from '@playwright/test'
import { startWith } from './prefs'

startWith({ default_mode: 'editor' })

async function open(page: Page, text: string): Promise<string> {
  const alias = (await (await page.request.post('/api/notes', { data: { content: text } })).json()).alias
  await page.goto('/n/' + alias)
  return alias
}

test('the bar at the bottom counts characters and words, and follows edits and the selection', async ({ page }) => {
  await open(page, '# Plan\n\nWe ship it.\n')
  const total = page.getByTestId('text-stats-total')
  await expect(total).toHaveText('20 characters · 4 words')

  await page.getByTestId('editor').locator('.cm-line', { hasText: 'We ship it.' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Today')
  await expect(total).toHaveText('26 characters · 5 words')

  await page.keyboard.press('Shift+Home')
  await expect(page.getByTestId('text-stats-selection')).toHaveText('Selected: 17 characters · 4 words')
  await page.keyboard.press('End')
  await expect(page.getByTestId('text-stats-selection')).toHaveCount(0)
})

test('the view mode shows the count too', async ({ page }) => {
  const alias = await open(page, 'one two three\n')
  await page.goto(`/n/${alias}?view`)
  await expect(page.getByTestId('text-stats-total')).toHaveText('14 characters · 3 words')
})
