import { expect, test, type Page } from '@playwright/test'

// Moves by drag come with the document tree, which is off until the user turns it on. The grid is off too. The e2e
// server has one local user, so each test puts both back.
test.beforeEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: 'on' } })
})
test.afterEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: '', grid_view: '', list_view: '' } })
})

// makeBox makes a folder with a subfolder and two documents in it. The boxes share one folder at the top level:
// the tests of the tree drag between top-level rows, which must stay near the top of the sidebar.
async function makeBox(page: Page) {
  const id = Date.now().toString(36)
  const folder = async (name: string, parent = '') =>
    (await (await page.request.post('/api/folders', { data: { name, parent } })).json()).folder.id as string
  const top = (await (await page.request.get('/api/folders?scope=mine')).json()).folders as { id: string; name: string }[]
  const all = top.find((f) => f.name === 'Drag tests')?.id ?? (await folder('Drag tests'))
  const note = async (title: string, to: string) => {
    const alias = (await (await page.request.post('/api/notes', { data: { content: `# ${title}\n` } })).json()).alias as string
    await page.request.post('/api/move', { data: { notes: [alias], folders: [], to } })
    return alias
  }
  const box = await folder(`Drag box ${id}`, all)
  const sub = await folder(`Drag sub ${id}`, box)
  await note(`Drag one ${id}`, box)
  await note(`Drag two ${id}`, box)
  return { id, box, sub }
}

const childNames = async (page: Page, parent: string) => {
  const r = await (await page.request.get('/api/tree?parent=' + parent)).json()
  return [...r.folders.map((f: { name: string }) => f.name), ...r.notes.map((n: { title: string }) => n.title)]
}

const noteRow = (page: Page, title: string) => page.getByTestId('note-list').locator('li', { hasText: title })
const folderRow = (page: Page, name: string) => page.getByTestId('folder-list').locator('li', { hasText: name })

test('drag a document onto a folder row, back up the path, and undo', async ({ page }) => {
  const { id, box, sub } = await makeBox(page)
  await page.goto('/f/' + box)
  // The row drags the item, not the address of its link.
  await expect(noteRow(page, `Drag one ${id}`)).toHaveAttribute('draggable', 'true')
  await expect(noteRow(page, `Drag one ${id}`).getByRole('link')).toHaveAttribute('draggable', 'false')

  await noteRow(page, `Drag one ${id}`).dragTo(folderRow(page, `Drag sub ${id}`))
  await expect(page.getByText(`Moved “Drag one ${id}” to Drag sub ${id}`)).toBeVisible()
  await expect(noteRow(page, `Drag one ${id}`)).toHaveCount(0)
  expect(await childNames(page, sub)).toContain(`Drag one ${id}`)

  // In the subfolder, a folder of the path takes the drop.
  await page.goto('/f/' + sub)
  const crumbs = page.getByTestId('breadcrumb')
  await noteRow(page, `Drag one ${id}`).dragTo(crumbs.getByRole('link', { name: `Drag box ${id}` }))
  await expect(page.getByText(`Moved “Drag one ${id}” to Drag box ${id}`)).toBeVisible()
  expect(await childNames(page, box)).toContain(`Drag one ${id}`)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => childNames(page, sub)).toContain(`Drag one ${id}`)
  await expect(noteRow(page, `Drag one ${id}`)).toBeVisible()
})

test('a folder does not drop on itself', async ({ page }) => {
  const { id, box } = await makeBox(page)
  await page.goto('/f/' + box)
  const sub = folderRow(page, `Drag sub ${id}`)
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await sub.dispatchEvent('dragstart', { dataTransfer })
  await sub.dispatchEvent('dragover', { dataTransfer })
  await expect(sub).not.toHaveAttribute('data-move-over')
  // The page refuses too: the folder is already here.
  await page.getByTestId('page-drop').dispatchEvent('dragover', { dataTransfer })
  await expect(page.getByTestId('page-drop')).not.toHaveAttribute('data-move-over')
  await sub.dispatchEvent('dragend', { dataTransfer })
})

test('selected cards of the grid move together', async ({ page, request }) => {
  await request.patch('/api/me/prefs', { data: { grid_view: 'on', list_view: 'grid' } })
  const { id, box, sub } = await makeBox(page)
  await page.goto('/f/' + box)
  const grid = page.getByTestId('item-grid')
  for (const t of [`Drag one ${id}`, `Drag two ${id}`]) {
    const card = grid.getByTestId('note-list').locator('li', { hasText: t })
    await card.hover()
    await card.getByRole('checkbox', { name: 'Select ' + t }).click()
  }
  await grid.getByTestId('note-list').locator('li', { hasText: `Drag two ${id}` }).dragTo(grid.getByTestId('folder-list').locator('li', { hasText: `Drag sub ${id}` }))
  await expect(page.getByText(`Moved 2 items to Drag sub ${id}`)).toBeVisible()
  await expect.poll(() => childNames(page, sub)).toEqual(expect.arrayContaining([`Drag one ${id}`, `Drag two ${id}`]))
  await expect(grid.getByTestId('note-list')).toHaveCount(0)
})

test('items drag from the list into the tree, and from the tree onto the page', async ({ page }) => {
  const { id, box, sub } = await makeBox(page)
  await page.goto('/f/' + box)
  const tree = page.getByTestId('doc-sidebar')
  const treeRow = (name: string) => tree.getByRole('treeitem', { name, exact: true })
  await expect(treeRow(`Drag sub ${id}`)).toBeVisible()

  await noteRow(page, `Drag one ${id}`).dragTo(treeRow(`Drag sub ${id}`))
  await expect(page.getByText(`Moved “Drag one ${id}” to Drag sub ${id}`)).toBeVisible()
  await expect(noteRow(page, `Drag one ${id}`)).toHaveCount(0)
  expect(await childNames(page, sub)).toContain(`Drag one ${id}`)

  // The tree opened Drag sub. Its document drops on the page, into the folder that the page shows.
  await treeRow(`Drag one ${id}`).dragTo(page.getByTestId('page-drop'), { targetPosition: { x: 20, y: 20 } })
  await expect(page.getByText(`Moved “Drag one ${id}” to Drag box ${id}`)).toBeVisible()
  await expect(noteRow(page, `Drag one ${id}`)).toBeVisible()
  expect(await childNames(page, box)).toContain(`Drag one ${id}`)
})

test('with the document tree off, rows do not drag and links drag their address', async ({ page, request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: 'off' } })
  const { id, box } = await makeBox(page)
  await page.goto('/f/' + box)
  const one = noteRow(page, `Drag one ${id}`)
  await expect(one).toBeVisible()
  await expect(one).not.toHaveAttribute('draggable')
  await expect(one.getByRole('link')).not.toHaveAttribute('draggable')
  await expect(folderRow(page, `Drag sub ${id}`)).not.toHaveAttribute('draggable')
  await expect(page.getByTestId('breadcrumb').getByRole('link').first()).not.toHaveAttribute('draggable')
})
