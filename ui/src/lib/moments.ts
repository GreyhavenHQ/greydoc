import type { Source } from '@/lib/authors'
import { snapshotTitle, type Snapshot } from '@/lib/snapshots'

// RevisionInfo is an edit session as the timeline lists it, without its text.
export interface RevisionInfo {
  id: number
  authors: { user_id: string; name: string; source: Source }[]
  sources: Source[]
  added: number
  removed: number
  started_at: string
  ended_at: string
}

// A moment is a card of the Time Machine: a snapshot, or an edit session when they are shown.
export type Moment = { key: string; kind: 'snapshot'; at: string; snapshot: Snapshot } | { key: string; kind: 'revision'; at: string; revision: RevisionInfo }

// moments merges snapshots and edit sessions, newest first. A snapshot comes before a session of the same time.
export function moments(snaps: Snapshot[], revs: RevisionInfo[]): Moment[] {
  const out: Moment[] = [
    ...snaps.map((s): Moment => ({ key: 's' + s.id, kind: 'snapshot', at: s.created_at, snapshot: s })),
    ...revs.map((r): Moment => ({ key: 'r' + r.id, kind: 'revision', at: r.ended_at, revision: r })),
  ]
  return out.sort((a, b) => (a.at === b.at ? (a.kind === b.kind ? 0 : a.kind === 'snapshot' ? -1 : 1) : a.at < b.at ? 1 : -1))
}

export function authorNames(r: RevisionInfo): string {
  const names = [...new Set(r.authors.map((a) => a.name || 'someone'))]
  return names.length ? names.join(', ') : 'someone'
}

export function momentTitle(m: Moment): string {
  return m.kind === 'snapshot' ? snapshotTitle(m.snapshot) : `Edit by ${authorNames(m.revision)}`
}

// keepSelection finds the card to select after the list changed: the same card, or else the newest card
// at or before its time. It returns the index in the stack, where 0 is now and 1 is the newest moment.
export function keepSelection(list: Moment[], key: string, at: string): number {
  const same = list.findIndex((m) => m.key === key)
  if (same >= 0) return same + 1
  const older = list.findIndex((m) => m.at <= at)
  return older >= 0 ? older + 1 : list.length
}

// dayLabel names the day of a moment on the time bar: "Today", or the month and day.
export function dayLabel(iso: string, today = new Date()): string {
  const d = new Date(iso)
  if (d.toDateString() === today.toDateString()) return 'Today'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
}

// dayStarts marks the first moment of each day in a list that goes from the oldest to the newest.
export function dayStarts(oldestFirst: { at: string }[]): boolean[] {
  let last = ''
  return oldestFirst.map((m) => {
    const day = new Date(m.at).toDateString()
    const start = day !== last
    last = day
    return start
  })
}
