import { describe, expect, it } from 'vitest'
import { authorNames, dayLabel, dayStarts, keepSelection, momentTitle, moments, type RevisionInfo } from './moments'
import type { Snapshot } from './snapshots'

const snap = (id: string, at: string, name = ''): Snapshot => ({ id, name, kind: 'manual', size: 1, created_by_name: 'Ana', created_at: at })
const rev = (id: number, at: string, names: string[] = ['Ben']): RevisionInfo => ({
  id,
  authors: names.map((n) => ({ user_id: n, name: n, source: 'human' })),
  sources: ['human'],
  added: 1,
  removed: 0,
  started_at: at,
  ended_at: at,
})

describe('moments', () => {
  it('merges snapshots and edit sessions newest first, a snapshot before a session of the same time', () => {
    const list = moments([snap('a', '2026-12-01T10:00:00.000000Z'), snap('b', '2026-12-03T10:00:00.000000Z')], [rev(1, '2026-12-02T10:00:00.000000Z'), rev(2, '2026-12-03T10:00:00.000000Z')])
    expect(list.map((m) => m.key)).toEqual(['sb', 'r2', 'r1', 'sa'])
  })

  it('names an edit session by its authors', () => {
    expect(authorNames(rev(1, 'x', ['Ana', 'Ben', 'Ana']))).toBe('Ana, Ben')
    expect(authorNames(rev(1, 'x', []))).toBe('someone')
    expect(momentTitle(moments([], [rev(1, 'x', ['Ana'])])[0])).toBe('Edit by Ana')
    expect(momentTitle(moments([snap('a', 'x', 'Draft')], [])[0])).toBe('Draft')
  })
})

describe('keepSelection', () => {
  const list = moments([snap('a', '2026-12-01T10:00:00.000000Z')], [rev(1, '2026-12-02T10:00:00.000000Z'), rev(2, '2026-12-03T10:00:00.000000Z')])

  it('keeps the same card', () => {
    expect(keepSelection(list, 'sa', '2026-12-01T10:00:00.000000Z')).toBe(3)
  })

  it('moves to the newest card at or before a card that is gone', () => {
    const snapsOnly = moments([snap('a', '2026-12-01T10:00:00.000000Z')], [])
    expect(keepSelection(snapsOnly, 'r2', '2026-12-03T10:00:00.000000Z')).toBe(1)
    expect(keepSelection(snapsOnly, 'r0', '2026-11-01T10:00:00.000000Z')).toBe(1)
  })
})

describe('time bar days', () => {
  it('marks the first moment of each day', () => {
    expect(dayStarts([{ at: '2026-12-01T09:00:00Z' }, { at: '2026-12-01T09:30:00Z' }, { at: '2026-12-02T09:00:00Z' }])).toEqual([true, false, true])
  })

  it('says Today for today', () => {
    const now = new Date('2026-12-08T12:00:00')
    expect(dayLabel(new Date('2026-12-08T09:00:00').toISOString(), now)).toBe('Today')
    expect(dayLabel(new Date('2026-12-01T09:00:00').toISOString(), now)).not.toBe('Today')
  })
})
