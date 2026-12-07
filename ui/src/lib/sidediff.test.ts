import { describe, expect, it } from 'vitest'
import { fold, sideBySide } from '@/lib/sidediff'

const lines = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `line ${i + from}`).join('\n') + '\n'

describe('sideBySide', () => {
  it('does not mark a last line without a newline as changed when a line is added after it', () => {
    const rows = sideBySide('a\nb', 'a\nb\nc')
    expect(rows.map((r) => r.kind)).toEqual(['same', 'same', 'added'])
    expect(rows[2].right).toEqual({ no: 3, text: 'c' })
  })

  it('puts a changed line next to its replacement, with the changed words', () => {
    const rows = sideBySide('a\nWe ship in May.\nb\n', 'a\nWe ship in June.\nb\n')
    expect(rows.map((r) => r.kind)).toEqual(['same', 'changed', 'same'])
    const changed = rows[1]
    expect(changed.left).toEqual({ no: 2, text: 'We ship in May.' })
    expect(changed.right).toEqual({ no: 2, text: 'We ship in June.' })
    expect(changed.parts?.filter((p) => p.removed).map((p) => p.value)).toEqual(['May'])
    expect(changed.parts?.filter((p) => p.added).map((p) => p.value)).toEqual(['June'])
  })

  it('aligns runs of different length against an empty side', () => {
    const rows = sideBySide('a\nold 1\nold 2\nz\n', 'a\nnew 1\nz\nadded\n')
    expect(rows.map((r) => [r.kind, r.left?.no ?? null, r.right?.no ?? null])).toEqual([
      ['same', 1, 1],
      ['changed', 2, 2],
      ['removed', 3, null],
      ['same', 4, 3],
      ['added', null, 4],
    ])
  })

})

describe('fold', () => {
  it('keeps three lines of context around a change and folds the rest', () => {
    const older = lines(20)
    const newer = older.replace('line 10\n', 'line ten\n')
    const items = fold(sideBySide(older, newer))
    const folds = items.filter((i) => 'fold' in i).map((i) => ('fold' in i ? i.fold : 0))
    expect(folds).toEqual([6, 7])
    expect(items.filter((i) => 'row' in i).length).toBe(7)
  })

  it('does not fold a short run', () => {
    expect(fold(sideBySide(lines(5), lines(5).replace('line 3', 'line three'))).every((i) => 'row' in i)).toBe(true)
  })
})
