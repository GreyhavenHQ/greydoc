import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'

// The tree is off until the user turns it on. The e2e server has one local user, so each test turns it off again.
test.beforeEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: 'on' } })
})
test.afterEach(async ({ request }) => {
  await request.patch('/api/me/prefs', { data: { doc_tree: '' } })
})

const row = (page: Page, name: string) => page.getByTestId('doc-sidebar').getByRole('treeitem', { name, exact: true })

async function makeTree(page: Page) {
  const id = Date.now().toString(36)
  const box = (await (await page.request.post('/api/folders', { data: { name: `Tree box ${id}` } })).json()).folder.id as string
  await page.request.post('/api/folders', { data: { name: `Tree inner ${id}`, parent: box } })
  const alias = (await (await page.request.post('/api/notes', { data: { content: `# Tree doc ${id}\n` } })).json()).alias as string
  await page.request.post('/api/move', { data: { notes: [alias], folders: [], to: box } })
  return { id, box, alias }
}

test('the tree opens folders, opens documents and follows the open page', async ({ page }) => {
  const { id, box, alias } = await makeTree(page)
  await page.goto('/')
  const tree = page.getByTestId('doc-sidebar')
  await expect(tree.getByRole('treeitem', { name: 'Documents', exact: true })).toHaveAttribute('aria-expanded', 'true')
  await expect(tree.getByRole('treeitem', { name: 'Documents', exact: true })).toHaveAttribute('aria-selected', 'true')

  const boxRow = row(page, `Tree box ${id}`)
  await expect(boxRow).toHaveAttribute('aria-expanded', 'false')
  await boxRow.getByRole('button', { name: `Expand Tree box ${id}` }).click()
  await expect(boxRow).toHaveAttribute('aria-expanded', 'true')
  // Folders come before documents.
  const names = await tree.getByRole('treeitem').allInnerTexts()
  expect(names.indexOf(`Tree inner ${id}`)).toBeLessThan(names.indexOf(`Tree doc ${id}`))

  await row(page, `Tree doc ${id}`).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp('/n/' + alias))
  await expect(row(page, `Tree doc ${id}`)).toHaveAttribute('aria-selected', 'true')

  // A folder page highlights the folder.
  await row(page, `Tree box ${id}`).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp('/f/' + box))
  await expect(row(page, `Tree box ${id}`)).toHaveAttribute('aria-selected', 'true')
})

test('a document opened from a link reveals its folder in the tree', async ({ page }) => {
  const { id, alias } = await makeTree(page)
  await page.goto('/')
  await page.getByTestId('doc-sidebar').getByRole('treeitem', { name: 'Documents', exact: true }).click({ button: 'right' })
  await page.getByTestId('tree-menu').getByRole('menuitem', { name: 'Collapse all folders' }).click()
  await page.goto('/n/' + alias)
  await expect(row(page, `Tree box ${id}`)).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, `Tree doc ${id}`)).toHaveAttribute('aria-selected', 'true')
})

test('folders, documents and roots have their own right-click menus', async ({ page }) => {
  const { id } = await makeTree(page)
  await page.goto('/')
  const menu = page.getByTestId('tree-menu')

  await row(page, `Tree box ${id}`).click({ button: 'right' })
  for (const item of ['Open', 'Expand', 'New document here', 'New folder here', 'Copy link', 'Rename…', 'Move…', 'Move to trash']) {
    await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
  }
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await row(page, `Tree box ${id}`).getByRole('button', { name: `Expand Tree box ${id}` }).click()
  await row(page, `Tree doc ${id}`).click({ button: 'right' })
  for (const item of ['Open', 'Open in a new tab', 'Copy link', 'Duplicate', 'Pin', 'Move…', 'Move to trash']) {
    await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
  }
  await expect(menu.getByRole('menuitem', { name: 'New folder here' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.getByTestId('doc-sidebar').getByRole('treeitem', { name: 'Documents', exact: true }).click({ button: 'right' })
  for (const item of ['Open', 'New document', 'New folder', 'Collapse all folders']) {
    await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')

  // Rename from the menu. The tree and the document list both show the new name.
  await row(page, `Tree box ${id}`).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Rename…' }).click()
  await page.getByLabel('Folder name').fill(`Tree renamed ${id}`)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, `Tree renamed ${id}`)).toBeVisible()
  await expect(page.getByTestId('folder-list')).toContainText(`Tree renamed ${id}`)

  // New folder here adds a child and opens the parent.
  await row(page, `Tree renamed ${id}`).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'New folder here' }).click()
  await page.getByLabel('Folder name').fill(`Tree child ${id}`)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, `Tree child ${id}`)).toBeVisible()
})

test('the tree works with the keyboard', async ({ page }) => {
  const { id, alias } = await makeTree(page)
  await page.goto('/')
  const box = row(page, `Tree box ${id}`)
  await box.focus()
  await page.keyboard.press('ArrowRight')
  await expect(box).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, `Tree inner ${id}`)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(row(page, `Tree inner ${id}`)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, `Tree doc ${id}`)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(box).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(box).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Shift+F10')
  await expect(page.getByTestId('tree-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(box).toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(row(page, `Tree inner ${id}`)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  await expect(row(page, `Tree doc ${id}`)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp('/n/' + alias))
})

test('a very deep folder stays inside the sidebar, with room for its name', async ({ page }) => {
  const id = Date.now().toString(36)
  let parent = ''
  const levels = 30
  for (let i = 1; i <= levels; i++) {
    const r = await page.request.post('/api/folders', { data: { name: `Deep ${i} ${id}`, parent } })
    expect(r.status()).toBe(201)
    parent = (await r.json()).folder.id
  }
  await page.request.post('/api/notes', { data: { content: `# Deep doc ${id}\n` } }).then(async (r) => {
    await page.request.post('/api/move', { data: { notes: [(await r.json()).alias], folders: [], to: parent } })
  })
  // The folder page opens every folder above it in the tree.
  await page.goto('/f/' + parent)
  const deepest = row(page, `Deep ${levels} ${id}`)
  await expect(deepest).toHaveAttribute('aria-selected', 'true')
  // The folder that the page shows is open too.
  await expect(deepest).toHaveAttribute('aria-expanded', 'true')
  const doc = row(page, `Deep doc ${id}`)
  await expect(doc).toBeVisible()

  const scroller = page.getByTestId('doc-sidebar').locator('> div').first()
  const { scrollWidth, clientWidth } = await scroller.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  const sidebar = (await page.getByTestId('doc-sidebar').boundingBox())!
  for (const r of [deepest, doc]) {
    const name = (await r.getByRole('link').locator('span').first().boundingBox())!
    expect(name.x + name.width).toBeLessThanOrEqual(sidebar.x + sidebar.width)
    expect(name.width).toBeGreaterThanOrEqual(60)
  }
  // Each row draws a guide line per folder level above it.
  await expect(doc.locator('span[aria-hidden]')).toHaveCount(levels)
})

const childNames = async (page: Page, parent: string) => {
  const r = await (await page.request.get('/api/tree?parent=' + parent)).json()
  return [...r.folders.map((f: { name: string }) => f.name), ...r.notes.map((n: { title: string }) => n.title)]
}

// dragRow drags with dispatched events. Other specs fill the top level of the shared e2e database, so two rows are
// not always in view together, and a real drag does not scroll the sidebar. The drop handler ends the drag.
async function dragRow(page: Page, src: Locator, dst: Locator) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await src.dispatchEvent('dragstart', { dataTransfer })
  await dst.dispatchEvent('dragover', { dataTransfer })
  await dst.dispatchEvent('drop', { dataTransfer })
}

test('drag a document to another folder, and undo it', async ({ page }) => {
  const { id, box } = await makeTree(page)
  const other = (await (await page.request.post('/api/folders', { data: { name: `Tree other ${id}` } })).json()).folder.id as string
  await page.goto('/')
  await row(page, `Tree box ${id}`).getByRole('button', { name: `Expand Tree box ${id}` }).click()
  await dragRow(page, row(page, `Tree doc ${id}`), row(page, `Tree other ${id}`))
  await expect(page.getByText(`Moved “Tree doc ${id}” to Tree other ${id}`)).toBeVisible()
  await expect(row(page, `Tree other ${id}`)).toHaveAttribute('aria-expanded', 'true')
  expect(await childNames(page, other)).toContain(`Tree doc ${id}`)
  expect(await childNames(page, box)).not.toContain(`Tree doc ${id}`)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => childNames(page, box)).toContain(`Tree doc ${id}`)
  // The tree follows: the document is back in its folder.
  await expect(row(page, `Tree doc ${id}`)).toHaveAttribute('aria-level', '3')
  expect(await childNames(page, other)).not.toContain(`Tree doc ${id}`)
})

// srcFolder makes a folder with one document in it. Test documents live in folders: folders always show, while the
// top level of a shared e2e database can hold more than one page of documents.
async function srcFolder(page: Page, name: string, doc: string) {
  const folder = (await (await page.request.post('/api/folders', { data: { name } })).json()).folder.id as string
  const alias = (await (await page.request.post('/api/notes', { data: { content: `# ${doc}\n` } })).json()).alias as string
  await page.request.post('/api/move', { data: { notes: [alias], folders: [], to: folder } })
  return folder
}

test('drag a folder onto a document, to the top level, and not into its own subfolder', async ({ page }) => {
  const { id, box } = await makeTree(page)
  const other = await srcFolder(page, `Tree other ${id}`, `Tree other doc ${id}`)
  await page.goto('/')
  await row(page, `Tree box ${id}`).getByRole('button', { name: `Expand Tree box ${id}` }).click()
  await row(page, `Tree other ${id}`).getByRole('button', { name: `Expand Tree other ${id}` }).click()

  // Into its own subfolder: the drop does nothing.
  await dragRow(page, row(page, `Tree box ${id}`), row(page, `Tree inner ${id}`))
  await expect(page.getByText(/^Moved “/)).toHaveCount(0)
  expect(await childNames(page, box)).toContain(`Tree inner ${id}`)

  // A drop on a document lands in that document's folder.
  await dragRow(page, row(page, `Tree inner ${id}`), row(page, `Tree other doc ${id}`))
  await expect(page.getByText(`Moved “Tree inner ${id}” to Tree other ${id}`)).toBeVisible()
  expect(await childNames(page, other)).toContain(`Tree inner ${id}`)

  // A drop on the root moves it to the top level.
  await dragRow(page, row(page, `Tree inner ${id}`), page.getByTestId('doc-sidebar').getByRole('treeitem', { name: 'Documents', exact: true }))
  await expect(page.getByText(`Moved “Tree inner ${id}” to Documents`)).toBeVisible()
  expect(await childNames(page, other)).not.toContain(`Tree inner ${id}`)
  expect(await childNames(page, 'mine')).toContain(`Tree inner ${id}`)
})

test('a closed folder opens while a dragged item rests on it', async ({ page }) => {
  const { id } = await makeTree(page)
  await srcFolder(page, `Tree src ${id}`, `Tree loose ${id}`)
  await page.goto('/')
  await row(page, `Tree src ${id}`).getByRole('button', { name: `Expand Tree src ${id}` }).click()
  const box = row(page, `Tree box ${id}`)
  await expect(box).toHaveAttribute('aria-expanded', 'false')
  // Playwright's own drag sends dragover only at the drop, so this test sends the events of a resting pointer itself.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await row(page, `Tree loose ${id}`).dispatchEvent('dragstart', { dataTransfer })
  await box.dispatchEvent('dragover', { dataTransfer })
  await expect(box).toHaveAttribute('data-drop-over', 'true')
  await expect(box).toHaveAttribute('aria-expanded', 'true')
  const inner = row(page, `Tree inner ${id}`)
  await inner.dispatchEvent('dragover', { dataTransfer })
  await inner.dispatchEvent('drop', { dataTransfer })
  await expect(page.getByText(`Moved “Tree loose ${id}” to Tree inner ${id}`)).toBeVisible()
})

test('the sidebar hides and comes back, and remembers it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('doc-sidebar')).toBeVisible()
  await page.getByRole('button', { name: /Toggle the document tree/ }).click()
  await expect(page.getByTestId('doc-sidebar')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: /Toggle the document tree/ })).toBeVisible()
  await expect(page.getByTestId('doc-sidebar')).toHaveCount(0)
  await page.keyboard.press('Control+Backslash')
  await expect(page.getByTestId('doc-sidebar')).toBeVisible()
})

test('on a narrow screen the tree is a drawer', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto('/')
  await expect(page.getByTestId('doc-sidebar')).toBeHidden()
  await page.getByRole('button', { name: /Toggle the document tree/ }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('treeitem', { name: 'Documents', exact: true })).toBeVisible()
})

// The greydoc with OIDC that e2e/fake-idp.mjs starts.
const oidc = 'http://127.0.0.1:3996'

async function signIn(browser: Browser, user: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: oidc })
  const page = await ctx.newPage()
  await page.goto('http://127.0.0.1:3997/as/' + user)
  await page.goto('/auth/login?next=/')
  await expect(page).toHaveURL(oidc + '/')
  return page
}

test('a drop that changes access asks first and lists the changes', async ({ browser }) => {
  const id = Date.now().toString(36)
  const alice = await signIn(browser, 'alice')
  // bob must have signed in once before alice can share with him.
  await signIn(browser, 'bob')
  await alice.request.patch('/api/me/prefs', { data: { doc_tree: 'on' } })
  const team = (await (await alice.request.post('/api/folders', { data: { name: `Tree team ${id}` } })).json()).folder.id as string
  await alice.request.put(`/api/folders/${team}/permissions/users/bob`, { data: { level: 'write' } })
  await srcFolder(alice, `Tree mine ${id}`, `Tree private ${id}`)

  await alice.goto('/')
  await row(alice, `Tree mine ${id}`).getByRole('button', { name: `Expand Tree mine ${id}` }).click()
  await row(alice, `Tree private ${id}`).dragTo(row(alice, `Tree team ${id}`))
  const dialog = alice.getByTestId('drop-confirm')
  await expect(dialog).toContainText(`Move “Tree private ${id}” to Tree team ${id}?`)
  await expect(dialog).toContainText('Gains access')
  await expect(dialog).toContainText('Bob: no access → can edit')
  await dialog.getByRole('button', { name: 'Move' }).click()
  await expect(alice.getByText(`Moved “Tree private ${id}” to Tree team ${id}`)).toBeVisible()
  expect(await childNames(alice, team)).toContain(`Tree private ${id}`)
})

test('Shared with me lists what others shared, with the owner, and its own menu', async ({ browser }) => {
  const id = Date.now().toString(36)
  const alice = await signIn(browser, 'alice')
  const bob = await signIn(browser, 'bob')
  await bob.request.patch('/api/me/prefs', { data: { doc_tree: 'on' } })
  const project = (await (await alice.request.post('/api/folders', { data: { name: `Tree shared ${id}` } })).json()).folder.id as string
  await alice.request.put(`/api/folders/${project}/permissions/users/bob`, { data: { level: 'read' } })

  await bob.goto('/')
  const tree = bob.getByTestId('doc-sidebar')
  await expect(tree.getByRole('treeitem', { name: 'My documents', exact: true })).toBeVisible()
  const shared = row(bob, `Tree shared ${id}`)
  await expect(shared).toContainText(/alice/i)
  await shared.click({ button: 'right' })
  const menu = bob.getByTestId('tree-menu')
  await expect(menu.getByRole('menuitem', { name: 'Share…' })).toBeVisible()
  // Read access: no create, rename, move or trash.
  for (const item of ['New document here', 'Rename…', 'Move…', 'Move to trash']) {
    await expect(menu.getByRole('menuitem', { name: item })).toHaveCount(0)
  }
  await bob.keyboard.press('Escape')
  await tree.getByRole('treeitem', { name: 'Shared with me', exact: true }).click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: 'New folder' })).toHaveCount(0)
  await expect(menu.getByRole('menuitem', { name: 'Collapse all folders' })).toBeVisible()
})

test('on a phone the tree button takes the place of the logo, and the editor header fits', async ({ page }) => {
  const { alias } = await makeTree(page)
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/n/' + alias)
  await expect(page.getByRole('button', { name: /Toggle the document tree/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Back to Tree box/ })).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
