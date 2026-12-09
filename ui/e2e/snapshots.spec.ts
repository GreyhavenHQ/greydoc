import { expect, test } from '@playwright/test'
import { baseline } from './prefs'

test.beforeEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { snapshots: 'on' } })
})
test.afterEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { ...baseline, snapshots: '' } })
})

const newNote = async (request: import('@playwright/test').APIRequestContext, text: string) =>
  (await (await request.post('/api/notes', { data: { content: text } })).json()).alias as string

test('take a snapshot, compare it with the current text and restore it', async ({ page, request }) => {
  const alias = await newNote(request, '# Plan\n')
  await page.goto('/n/' + alias)
  const content = page.locator('[data-testid=editor] .cm-content')
  await expect(content).toContainText('# Plan')

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Take snapshot' }).click()
  await page.getByLabel('Name (optional)').fill('First draft')
  await page.getByTestId('take-snapshot').getByRole('button', { name: 'Take snapshot' }).click()
  await expect(page.getByText('Snapshot taken')).toBeVisible()

  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nA new line')
  await expect(content).toContainText('A new line')

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Timeline' }).click()
  const row = page.getByTestId('timeline-snapshot').filter({ hasText: 'First draft' })
  await row.getByRole('button', { name: /First draft/ }).click()
  const sides = row.getByTestId('side-by-side')
  await expect(sides.locator('[data-side=right]', { hasText: 'A new line' })).toHaveCount(1)
  await expect(sides.locator('[data-side=left]', { hasText: 'A new line' })).toHaveCount(0)
  await expect(sides).toContainText('Current text')
  page.once('dialog', (d) => d.accept())
  await row.getByRole('button', { name: 'Restore this snapshot' }).click()
  await expect(content).not.toContainText('A new line')
  await expect(page.getByTestId('timeline')).toContainText('restored the snapshot “First draft”')
})

test('snapshot settings set the schedule and the maximum', async ({ page, request }) => {
  const alias = await newNote(request, 'text\n')
  for (const name of ['a', 'b', 'c']) await request.post(`/api/notes/${alias}/snapshots`, { data: { name } })
  await page.goto('/n/' + alias)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Snapshot settings' }).click()
  const dialog = page.getByTestId('snapshot-settings')
  await expect(dialog.getByTestId('snapshot-usage')).toContainText('3 of 100 used')
  await dialog.getByLabel('Automatic snapshots').click()
  await page.getByRole('option', { name: 'Every day' }).click()
  await dialog.getByLabel('Maximum number of snapshots').fill('2')
  await expect(dialog).toContainText('Saving deletes the 1 oldest snapshot.')
  page.once('dialog', (d) => d.accept())
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  const r = await (await request.get(`/api/notes/${alias}/snapshots`)).json()
  expect(r.settings).toMatchObject({ interval_seconds: 86400, max: 2 })
  expect(r.snapshots.map((s: { name: string }) => s.name)).toEqual(['c', 'b'])
})

test('with the preference off there are no snapshot items', async ({ page, request }) => {
  await request.patch('/api/me/prefs', { data: { snapshots: 'off' } })
  const alias = await newNote(request, 'text\n')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'hidden' } })
  await page.goto('/n/' + alias)
  await page.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: 'Take snapshot' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Timeline' }).click()
  await expect(page.getByTestId('timeline')).toContainText('created the document')
  await expect(page.getByTestId('timeline-snapshot')).toHaveCount(0)
})

test('the structure view shows changed sections and compares two snapshots', async ({ page, request }) => {
  const alias = await newNote(request, '# Plan\n\nWe ship in May.\n\n## Risks\n\nHiring is slow.\n')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'Before' } })
  await page.goto('/n/' + alias)
  const content = page.locator('[data-testid=editor] .cm-content')
  await expect(content).toContainText('Hiring is slow.')
  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\n## Budget\n\nTen thousand.')
  await expect(content).toContainText('Ten thousand.')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'After' } })

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Timeline' }).click()
  const row = page.getByTestId('timeline-snapshot').filter({ hasText: 'Before' })
  await row.getByRole('button', { name: /Before/ }).click()
  await row.getByRole('tab', { name: 'Structure' }).click()
  await expect(row.getByTestId('structure-summary')).toHaveText('1 section added · 1 block added')
  await expect(row.locator('[data-op=added]').first()).toContainText('## Budget')

  await row.getByLabel('Compare with').click()
  await page.getByRole('option', { name: 'Compare with After' }).click()
  await expect(row.getByTestId('structure-summary')).toHaveText('1 section added · 1 block added')
  await row.getByRole('tab', { name: 'Text' }).click()
  await expect(row.getByTestId('snapshot-diff')).toContainText('Changes from “Before” to “After”')
})

test('the Time Machine steps back through snapshots, compares and restores', async ({ page, request }) => {
  const alias = await newNote(request, '# Plan\n\nVersion one.\n')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'One' } })
  await page.goto('/n/' + alias)
  const content = page.locator('[data-testid=editor] .cm-content')
  await expect(content).toContainText('Version one.')
  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\nVersion two.')
  await expect(content).toContainText('Version two.')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'Two' } })
  await page.keyboard.type('\n\nVersion three.')
  await expect(content).toContainText('Version three.')

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Time Machine' }).click()
  const tm = page.getByTestId('time-machine')
  await expect(tm.getByTestId('tm-front')).toContainText('Version three.')
  await expect(tm.getByTestId('tm-card')).toHaveCount(2)

  await page.keyboard.press('ArrowUp')
  await expect(tm.getByTestId('tm-selected')).toContainText('Two')
  await expect(tm.getByTestId('tm-front')).toContainText('Version two.')
  await expect(tm.getByTestId('tm-front')).not.toContainText('Version three.')

  await tm.getByTestId('tm-bar').getByRole('button', { name: /^One/ }).click()
  await expect(tm.getByTestId('tm-front')).not.toContainText('Version two.')
  await tm.getByRole('button', { name: 'Compare with now' }).click()
  await expect(tm.getByTestId('tm-diff').getByTestId('structure-summary')).toHaveText('2 blocks added')

  page.once('dialog', (d) => d.accept())
  await tm.getByRole('button', { name: 'Restore this snapshot' }).click()
  await expect(tm).toHaveCount(0)
  await expect(content).not.toContainText('Version two.')
  await expect(content).toContainText('Version one.')
})

test('the Time Machine shows edit sessions between snapshots when asked', async ({ browser, page, request }) => {
  const alias = await newNote(request, '# Plan\n\nVersion one.\n')
  await request.post(`/api/notes/${alias}/snapshots`, { data: { name: 'One' } })

  // An edit session closes at once when its only editor closes.
  const writer = await browser.newPage()
  await writer.goto('/n/' + alias)
  const writerContent = writer.locator('[data-testid=editor] .cm-content')
  await expect(writerContent).toContainText('Version one.')
  await writerContent.click()
  await writer.keyboard.press('ControlOrMeta+End')
  await writer.keyboard.type('\n\nVersion two.')
  await expect.poll(async () => (await request.get(`/api/notes/${alias}/download.md`)).text()).toContain('Version two.')
  await writer.close()
  const newestRevisionText = async () => {
    const entries = (await (await request.get(`/api/notes/${alias}/timeline`)).json()).entries as { kind: string; revision?: { id: number } }[]
    const rev = entries.find((e) => e.kind === 'revision')?.revision
    return rev ? ((await (await request.get(`/api/notes/${alias}/revisions/${rev.id}`)).json()).text as string) : ''
  }
  await expect.poll(newestRevisionText, { timeout: 15_000 }).toContain('Version two.')

  await page.goto('/n/' + alias)
  await expect(page.locator('[data-testid=editor] .cm-content')).toContainText('Version two.')
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Time Machine' }).click()
  const tm = page.getByTestId('time-machine')
  await expect(tm.getByTestId('tm-card')).toHaveCount(1)
  await expect(tm.locator('[data-kind=revision]')).toHaveCount(0)

  await tm.getByRole('switch', { name: 'Show edit sessions' }).click()
  await expect(tm.locator('[data-testid=tm-card][data-kind=revision]').first()).toBeAttached()
  await page.keyboard.press('ArrowUp')
  await expect(tm.getByTestId('tm-selected')).toContainText('Edit by')
  await expect(tm.getByTestId('tm-front')).toContainText('Version two.')
  await expect(tm.getByTestId('tm-front')).toContainText('Edit session')
  await tm.getByRole('button', { name: 'Compare with now' }).click()
  await expect(tm.getByTestId('tm-diff')).toContainText('The current text is the same as this version.')
  await expect(tm.getByRole('button', { name: 'Restore this version' })).toBeVisible()

  // Without edit sessions, the selection moves to the newest snapshot before the session.
  await tm.getByRole('switch', { name: 'Show edit sessions' }).click()
  await expect(tm.getByTestId('tm-selected')).toContainText('One')
  await expect(tm.locator('[data-kind=revision]')).toHaveCount(0)
})
