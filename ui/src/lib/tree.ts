import { atLeast, noteTitle, type FolderSummary, type Level, type NoteSummary } from '@/lib/api'

// A tree node is a root (mine or shared) or a folder id.
export type RootKey = 'mine' | 'shared'

export interface TreeFolder extends FolderSummary {
  level: Level
}

// TreeData is what /api/tree returns for one node.
export interface TreeData {
  folders: TreeFolder[]
  notes: NoteSummary[]
  more: boolean
}

export type Row =
  | { kind: 'root'; key: string; node: RootKey; depth: number; label: string; parent?: undefined }
  | { kind: 'folder'; key: string; node: string; depth: number; folder: TreeFolder; parent: string }
  | { kind: 'note'; key: string; depth: number; note: NoteSummary; parent: string }
  | { kind: 'more'; key: string; node: string; depth: number; parent: string }
  | { kind: 'status'; key: string; depth: number; text: string; parent: string }

export const rootRowKey = (node: RootKey) => 'r:' + node
export const folderRowKey = (id: string) => 'f:' + id
export const noteRowKey = (id: string) => 'n:' + id

// Indent: levels 1 to 6 indent 12px each, deeper levels 4px each, so a deep tree stays narrow.
const fullStep = 12
const deepStep = 4
const fullLevels = 6

// indentPx is the left padding of a row at depth, before the cap of indentCss.
export const indentPx = (depth: number) => 4 + fullStep * Math.min(depth, fullLevels) + deepStep * Math.max(0, depth - fullLevels)

// rowReserve is the row width that the indent never takes: chevron, icon and gaps (50px) and 96px of name.
export const rowReserve = 146

// indentCss caps an indent so the name keeps its room at any sidebar width. Percentages are of the tree width.
export const indentCss = (px: number) => `min(${px}px, max(0px, 100% - ${rowReserve}px))`

// guideOffsets are the indents of the ancestor rows below the roots, where the row draws its guide lines.
export const guideOffsets = (depth: number) => Array.from({ length: Math.max(0, depth - 1) }, (_, i) => indentPx(i + 1))

// expandable tells whether a row has a chevron.
export const expandable = (r: Row) => r.kind === 'root' || (r.kind === 'folder' && r.folder.items > 0)

// nodeOf is the tree node a root or folder row opens, for the open set and the data map.
export const nodeOf = (r: Row) => (r.kind === 'root' || r.kind === 'folder' ? r.node : undefined)

// focusable rows take part in keyboard moves. Status rows (loading, empty) do not.
export const focusable = (r: Row) => r.kind !== 'status'

export const rowLabel = (r: Row) =>
  r.kind === 'root' ? r.label : r.kind === 'folder' ? r.folder.name : r.kind === 'note' ? noteTitle(r.note) : r.kind === 'more' ? 'Show more' : r.text

// flatten lists the visible rows in screen order. missing collects open nodes that have no data yet.
export function flatten(roots: { node: RootKey; label: string }[], open: Set<string>, data: Record<string, TreeData | undefined>) {
  const rows: Row[] = []
  const missing: string[] = []
  const children = (node: string, parentKey: string, depth: number) => {
    const d = data[node]
    if (!d) {
      missing.push(node)
      rows.push({ kind: 'status', key: 's:' + node, depth, text: 'Loading…', parent: parentKey })
      return
    }
    if (d.folders.length === 0 && d.notes.length === 0) {
      rows.push({ kind: 'status', key: 's:' + node, depth, text: node === 'shared' ? 'Nothing shared yet' : 'Empty', parent: parentKey })
      return
    }
    for (const f of d.folders) {
      const key = folderRowKey(f.id)
      const row: Row = { kind: 'folder', key, node: f.id, depth, folder: f, parent: parentKey }
      rows.push(row)
      if (open.has(f.id) && expandable(row)) children(f.id, key, depth + 1)
    }
    for (const n of d.notes) rows.push({ kind: 'note', key: noteRowKey(n.id), depth, note: n, parent: parentKey })
    if (d.more) rows.push({ kind: 'more', key: 'm:' + node, node, depth, parent: parentKey })
  }
  for (const r of roots) {
    const key = rootRowKey(r.node)
    rows.push({ kind: 'root', key, node: r.node, depth: 0, label: r.label })
    if (open.has(r.node)) children(r.node, key, 1)
  }
  return { rows, missing }
}

// DragSource is what a drag carries, as dropTarget needs it: the row keys of the items and the row key of their place.
export interface DragSource {
  keys: string[]
  parent?: string
}

// dropTarget finds where dragged items land when they are dropped on over: a folder that the viewer can edit, or
// My documents. A drop on a document lands in the document's folder. to is the folder id for /api/move, empty for the
// top level. It returns null when the drop is not allowed: no edit access, the place the items already are, Shared
// with me, or a folder into itself or into a folder below it.
export function dropTarget(rows: Row[], src: DragSource, over: Row): { row: Row; to: string } | null {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const t = over.kind === 'root' || over.kind === 'folder' ? over : over.parent ? byKey.get(over.parent) : undefined
  if (!t) return null
  let to: string
  if (t.kind === 'root' && t.node === 'mine') to = ''
  else if (t.kind === 'folder' && atLeast(t.folder.level, 'write')) to = t.folder.id
  else return null
  if (src.parent === t.key) return null
  const keys = new Set(src.keys)
  for (let k: string | undefined = t.key; k; k = byKey.get(k)?.parent) if (keys.has(k)) return null
  return { row: t, to }
}

// undoTarget is where items go back to after a move, from the row key of their old place: the folder id, empty for
// the top level, or null when the old place is not a folder of the viewer's tree or is not one place.
export function undoTarget(parent?: string): string | null {
  if (parent === rootRowKey('mine')) return ''
  if (parent?.startsWith('f:')) return parent.slice(2)
  return null
}

// TreeMove is what a key press does: move the focus, open or close a node, or activate the focused row.
export type TreeMove = { focus: string } | { toggle: string } | { activate: string } | null

// keyMove follows the WAI-ARIA tree pattern: Up, Down, Home, End, Right opens or enters, Left closes or goes to the parent.
export function keyMove(rows: Row[], current: string, key: string, open: Set<string>): TreeMove {
  const list = rows.filter(focusable)
  const i = list.findIndex((r) => r.key === current)
  if (i < 0) return list.length ? { focus: list[0].key } : null
  const row = list[i]
  const node = nodeOf(row)
  const isOpen = !!node && open.has(node)
  switch (key) {
    case 'ArrowDown':
      return i + 1 < list.length ? { focus: list[i + 1].key } : null
    case 'ArrowUp':
      return i > 0 ? { focus: list[i - 1].key } : null
    case 'Home':
      return { focus: list[0].key }
    case 'End':
      return { focus: list[list.length - 1].key }
    case 'ArrowRight':
      if (!node || !expandable(row)) return null
      if (!isOpen) return { toggle: node }
      return i + 1 < list.length && list[i + 1].parent === row.key ? { focus: list[i + 1].key } : null
    case 'ArrowLeft':
      if (node && isOpen && expandable(row)) return { toggle: node }
      return row.parent ? { focus: row.parent } : null
    case 'Enter':
      return { activate: row.key }
    default:
      return null
  }
}

// typeAhead finds the next focusable row after current whose label starts with prefix, wrapping around.
export function typeAhead(rows: Row[], current: string, prefix: string): string | null {
  const list = rows.filter(focusable)
  const p = prefix.toLowerCase()
  const start = list.findIndex((r) => r.key === current)
  // One letter moves on to the next match. More letters keep the current row while it still matches.
  const from = p.length > 1 ? Math.max(start, 0) : start + 1
  for (let k = 0; k < list.length; k++) {
    const r = list[(from + k) % list.length]
    if (rowLabel(r).toLowerCase().startsWith(p)) return r.key
  }
  return null
}
