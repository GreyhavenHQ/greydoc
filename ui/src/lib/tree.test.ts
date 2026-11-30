import { describe, expect, it } from 'vitest'
import type { NoteSummary } from './api'
import { dropTarget, flatten, guideOffsets, indentCss, indentPx, keyMove, typeAhead, undoTarget, type Row, type TreeData, type TreeFolder } from './tree'

const folder = (id: string, name: string, items = 1): TreeFolder => ({
  id,
  name,
  owner: 'alice',
  updated_at: '',
  has_children: false,
  items,
  level: 'full',
})
const note = (id: string, title: string): NoteSummary => ({
  id,
  alias: id,
  title,
  description: '',
  tags: [],
  owner: 'alice',
  owner_id: 'a',
  updated_at: '',
  pinned: false,
  view_count: 0,
  slides: false,
})

const roots = [
  { node: 'mine' as const, label: 'My documents' },
  { node: 'shared' as const, label: 'Shared with me' },
]
const data: Record<string, TreeData> = {
  mine: { folders: [folder('p', 'Project'), folder('e', 'Empty', 0)], notes: [note('a', 'Alpha'), note('b', 'Beta')], more: true },
  p: { folders: [], notes: [note('c', 'Plan')], more: false },
  shared: { folders: [], notes: [], more: false },
}

describe('flatten', () => {
  it('lists open nodes in order and asks for the missing ones', () => {
    const { rows, missing } = flatten(roots, new Set(['mine', 'p', 'shared', 'e']), { mine: data.mine, p: data.p })
    expect(rows.map((r) => r.key)).toEqual(['r:mine', 'f:p', 'n:c', 'f:e', 'n:a', 'n:b', 'm:mine', 'r:shared', 's:shared'])
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 1, 1, 1, 1, 0, 1])
    // An empty folder has no chevron, so it is not loaded even when its id is in the open set.
    expect(missing).toEqual(['shared'])
  })

  it('shows an empty status under an empty root', () => {
    const { rows } = flatten(roots, new Set(['shared']), data)
    expect(rows.map((r) => r.key)).toEqual(['r:mine', 'r:shared', 's:shared'])
  })
})

describe('keyMove', () => {
  const open = new Set(['mine', 'p', 'shared'])
  const { rows } = flatten(roots, open, data)

  it('moves up and down over focusable rows only', () => {
    expect(keyMove(rows, 'm:mine', 'ArrowDown', open)).toEqual({ focus: 'r:shared' })
    // The status row under Shared with me is skipped.
    expect(keyMove(rows, 'r:shared', 'ArrowDown', open)).toBeNull()
    expect(keyMove(rows, 'r:mine', 'ArrowUp', open)).toBeNull()
    expect(keyMove(rows, 'n:a', 'Home', open)).toEqual({ focus: 'r:mine' })
    expect(keyMove(rows, 'n:a', 'End', open)).toEqual({ focus: 'r:shared' })
  })

  it('opens, enters, closes and goes to the parent', () => {
    expect(keyMove(rows, 'f:p', 'ArrowRight', open)).toEqual({ focus: 'n:c' })
    expect(keyMove(rows, 'f:p', 'ArrowRight', new Set(['mine']))).toEqual({ toggle: 'p' })
    expect(keyMove(rows, 'f:p', 'ArrowLeft', open)).toEqual({ toggle: 'p' })
    expect(keyMove(rows, 'n:c', 'ArrowLeft', open)).toEqual({ focus: 'f:p' })
    expect(keyMove(rows, 'f:e', 'ArrowRight', open)).toBeNull()
    expect(keyMove(rows, 'n:a', 'Enter', open)).toEqual({ activate: 'n:a' })
  })

  it('focuses the first row when the focus is unknown', () => {
    expect(keyMove(rows, 'gone', 'ArrowDown', open)).toEqual({ focus: 'r:mine' })
  })
})

describe('typeAhead', () => {
  const open = new Set(['mine', 'p'])
  const { rows } = flatten(roots, open, data)

  it('finds the next match and wraps around', () => {
    expect(typeAhead(rows, 'r:mine', 'p')).toBe('f:p')
    expect(typeAhead(rows, 'f:p', 'p')).toBe('n:c')
    expect(typeAhead(rows, 'n:c', 'p')).toBe('f:p')
    expect(typeAhead(rows, 'f:p', 'pla')).toBe('n:c')
    expect(typeAhead(rows, 'f:p', 'zz')).toBeNull()
  })
})

describe('indent', () => {
  it('indents 12px per level up to level 6, then 4px', () => {
    expect([0, 1, 6, 7, 32].map(indentPx)).toEqual([4, 16, 76, 80, 180])
  })

  it('caps the indent so the name keeps its room', () => {
    expect(indentCss(80)).toBe('min(80px, max(0px, 100% - 146px))')
  })

  it('draws a guide under each folder level above the row', () => {
    expect(guideOffsets(0)).toEqual([])
    expect(guideOffsets(1)).toEqual([])
    expect(guideOffsets(3)).toEqual([16, 28])
  })
})

describe('dropTarget', () => {
  const tree: Record<string, TreeData> = {
    mine: { folders: [folder('p', 'Project', 2), folder('r', 'Read only')], notes: [note('a', 'Alpha')], more: false },
    p: { folders: [folder('s', 'Specs')], notes: [note('c', 'Plan')], more: false },
    s: { folders: [], notes: [], more: false },
    shared: { folders: [], notes: [note('x', 'Theirs')], more: false },
  }
  tree.mine.folders[1] = { ...tree.mine.folders[1], level: 'read' }
  const { rows } = flatten(roots, new Set(['mine', 'p', 's', 'shared']), tree)
  const at = (key: string) => rows.find((r) => r.key === key) as Row
  const src = (key: string) => ({ keys: [key], parent: at(key).parent })
  const to = (from: string, over: string) => dropTarget(rows, src(from), at(over))?.to ?? null

  it('drops into folders that the viewer can edit and into My documents', () => {
    expect(to('n:a', 'f:p')).toBe('p')
    expect(to('n:c', 'r:mine')).toBe('')
    expect(to('n:a', 'f:r')).toBeNull()
    expect(to('n:a', 'r:shared')).toBeNull()
  })

  it('drops on a document into its folder', () => {
    expect(to('n:a', 'n:c')).toBe('p')
    expect(dropTarget(rows, src('n:a'), at('n:c'))?.row.key).toBe('f:p')
  })

  it('refuses the same place and a folder into itself or below it', () => {
    expect(to('n:c', 'f:p')).toBeNull()
    expect(to('f:p', 'f:p')).toBeNull()
    expect(to('f:p', 'f:s')).toBeNull()
    expect(to('f:p', 'n:c')).toBeNull()
    expect(to('f:s', 'r:mine')).toBe('')
  })

  it('takes several items, from one place or from more', () => {
    expect(dropTarget(rows, { keys: ['n:a', 'f:r'], parent: 'r:mine' }, at('f:s'))?.to).toBe('s')
    expect(dropTarget(rows, { keys: ['n:a', 'f:p'], parent: 'r:mine' }, at('f:s'))).toBeNull()
    expect(dropTarget(rows, { keys: ['n:a', 'n:c'] }, at('f:p'))?.to).toBe('p')
  })

  it('knows where an item goes back to', () => {
    expect(undoTarget(at('n:a').parent)).toBe('')
    expect(undoTarget(at('n:c').parent)).toBe('p')
    expect(undoTarget(at('n:x').parent)).toBeNull()
    expect(undoTarget(undefined)).toBeNull()
  })
})
