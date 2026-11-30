import { describe, expect, it } from 'vitest'
import { commonParent, dragGhost, itemsLabel } from './dragMove'

describe('dragGhost', () => {
  it('shows the icon of the kind and the name of one item', () => {
    const el = dragGhost(['Plan <b>', 'x'].slice(0, 1), 'note')
    expect(el.textContent).toBe('Plan <b>')
    expect(el.querySelectorAll('path')).toHaveLength(5)
    expect(el.querySelector('b')).toBeNull()
  })

  it('counts several items', () => {
    const el = dragGhost(['A', 'B', 'C'], 'folder')
    expect(el.textContent).toBe('3 items')
    expect(el.querySelectorAll('path')).toHaveLength(1)
  })
})

describe('labels and places', () => {
  it('quotes one name and counts more', () => {
    expect(itemsLabel(['Plan'])).toBe('“Plan”')
    expect(itemsLabel(['A', 'B'])).toBe('2 items')
  })

  it('finds the one place of all items', () => {
    expect(commonParent(['f:a', 'f:a'])).toBe('f:a')
    expect(commonParent(['f:a', 'r:mine'])).toBeUndefined()
    expect(commonParent([])).toBeUndefined()
  })
})
