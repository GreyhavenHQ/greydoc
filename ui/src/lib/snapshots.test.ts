import { describe as suite, expect, it } from 'vitest'
import { intervalLabel, pruneCount, snapshotTitle } from '@/lib/snapshots'
import { describe, type AuditEvent } from '@/lib/events'

const ev = (kind: string, data: Record<string, unknown>): AuditEvent => ({ id: '1', actor_name: 'Ann', source: 'human', kind, data, created_at: '' })

suite('snapshots', () => {
  it('names the schedule', () => {
    expect(intervalLabel(0)).toBe('Off')
    expect(intervalLabel(3600)).toBe('Every hour')
    expect(intervalLabel(30 * 60)).toBe('Every 30 minutes')
    expect(intervalLabel(6 * 3600)).toBe('Every 6 hours')
    expect(intervalLabel(3 * 86400)).toBe('Every 3 days')
  })
  it('counts the snapshots a lower maximum deletes', () => {
    expect(pruneCount(12, 10)).toBe(2)
    expect(pruneCount(3, 10)).toBe(0)
  })
  it('uses the name, or the date when there is no name', () => {
    expect(snapshotTitle({ name: 'Sent to review', created_at: '2026-12-05T10:00:00.000000Z' })).toBe('Sent to review')
    expect(snapshotTitle({ name: '', created_at: '2026-12-05T10:00:00.000000Z' })).not.toBe('')
  })
  it('describes snapshot events', () => {
    expect(describe(ev('snapshot.restore', { name: 'v1' }))).toBe('restored the snapshot “v1”')
    expect(describe(ev('snapshot.settings', { interval_seconds: 86400, max: 20 }))).toBe('set automatic snapshots every day, at most 20 snapshots')
    expect(describe(ev('snapshot.settings', { interval_seconds: 0, max: 5 }))).toBe('set no automatic snapshots, at most 5 snapshots')
    expect(describe(ev('snapshot.rename', { name: '' }))).toBe('removed the name of a snapshot')
  })
})
