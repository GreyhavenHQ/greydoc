import { api, withShare } from '@/lib/api'
import { shortDateTime } from '@/lib/time'

export interface Snapshot {
  id: string
  name: string
  kind: 'manual' | 'interval'
  size: number
  created_by?: string
  created_by_name: string
  created_at: string
  text?: string
}

export interface SnapshotSettings {
  interval_seconds: number
  max: number
  max_limit: number
  next_at?: string
}

export interface SnapshotDiff {
  against: string
  base: string
  other: string
  patch: string
  added: number
  removed: number
}

// MIN_INTERVAL is the shortest schedule the server accepts, in seconds.
export const MIN_INTERVAL = 5 * 60
export const MAX_INTERVAL = 365 * 24 * 60 * 60

// intervalPresets are the schedule choices. Any other value shows as a custom number of minutes.
export const intervalPresets: [number, string][] = [
  [0, 'Off'],
  [60 * 60, 'Every hour'],
  [24 * 60 * 60, 'Every day'],
  [7 * 24 * 60 * 60, 'Every week'],
]

export function intervalLabel(seconds: number): string {
  const preset = intervalPresets.find(([s]) => s === seconds)
  if (preset) return preset[1]
  const minutes = Math.round(seconds / 60)
  if (minutes % (24 * 60) === 0) return `Every ${minutes / (24 * 60)} days`
  if (minutes % 60 === 0) return `Every ${minutes / 60} hours`
  return `Every ${minutes} minutes`
}

export function snapshotTitle(s: Pick<Snapshot, 'name' | 'created_at'>): string {
  return s.name || shortDateTime(s.created_at)
}

// pruneCount is how many snapshots a new maximum deletes.
export function pruneCount(count: number, max: number): number {
  return Math.max(0, count - max)
}

const base = (alias: string) => `/api/notes/${alias}/snapshots`

export const listSnapshots = (alias: string) => api.get<{ snapshots: Snapshot[]; settings: SnapshotSettings }>(withShare(base(alias)))
export const createSnapshot = (alias: string, name: string) => api.post<{ snapshot: Snapshot; pruned: number }>(base(alias), { name })
export const renameSnapshot = (alias: string, id: string, name: string) => api.patch(`${base(alias)}/${id}`, { name })
export const deleteSnapshot = (alias: string, id: string) => api.del(`${base(alias)}/${id}`)
export const restoreSnapshot = (alias: string, id: string) => api.post(`${base(alias)}/${id}/restore`)
export const snapshotDiff = (alias: string, id: string, against = 'current') =>
  api.get<SnapshotDiff>(withShare(`${base(alias)}/${id}/diff?against=${encodeURIComponent(against)}`))
export const saveSnapshotSettings = (alias: string, interval_seconds: number, max: number) =>
  api.put<{ settings: SnapshotSettings; pruned: number }>(`/api/notes/${alias}/snapshot-settings`, { interval_seconds, max })
