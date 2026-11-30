import { useSyncExternalStore } from 'react'

// DragItems are the documents and folders that one drag carries, from the tree or from the document list.
// A drag cannot carry its data to dragover handlers, so the page keeps it here while the drag runs.
export interface DragItems {
  // notes are aliases and folders are ids, as /api/move takes them.
  notes: string[]
  folders: string[]
  // keys are the tree row keys of the items: n:<note id> and f:<folder id>.
  keys: string[]
  // parent is the tree row key of the place that all items come from: r:mine or f:<folder id>. It is undefined when
  // they come from more than one place.
  parent?: string
  // label names the items in messages: “Title”, or "3 items".
  label: string
}

export const dragType = 'application/x-greydoc-item'

let current: DragItems | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// startDrag starts a move. names are the names of the items, for the small picture under the pointer.
export function startDrag(e: React.DragEvent, items: DragItems, names: string[]) {
  current = items
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData(dragType, items.keys.join(' '))
  // The browser takes a picture of the element at once, so the element leaves the page on the next task.
  const ghost = dragGhost(names, items.notes.length === 0 ? 'folder' : 'note')
  document.body.appendChild(ghost)
  e.dataTransfer.setDragImage(ghost, 0, 0)
  setTimeout(() => ghost.remove(), 0)
  emit()
}

// Lucide paths of the FileText and Folder icons, as the rows show them.
const iconPaths = {
  note: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
}

// dragGhost is the picture under the pointer while items drag: the icon of their kind and the name, or the count of
// items. It is much smaller than the browser's picture of the whole row.
export function dragGhost(names: string[], kind: 'note' | 'folder'): HTMLElement {
  const el = document.createElement('div')
  el.className =
    'fixed top-0 -left-[9999px] flex max-w-64 items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-sm font-medium text-foreground shadow-md'
  el.dataset.testid = 'drag-ghost'
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
    svg.setAttribute(k, v)
  svg.setAttribute('class', 'shrink-0 text-muted-foreground')
  for (const d of iconPaths[kind]) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  const text = document.createElement('span')
  text.className = 'truncate'
  text.textContent = names.length === 1 ? names[0] : `${names.length} items`
  el.append(svg, text)
  return el
}

// endDrag runs on drop and on dragend. A dropped row can leave the page before its dragend, so drop handlers call it too.
export function endDrag() {
  if (!current) return
  current = null
  emit()
}

export const dragItems = () => current

export const useDragItems = () => useSyncExternalStore(subscribe, dragItems)

export const itemsLabel = (names: string[]) => (names.length === 1 ? `“${names[0]}”` : `${names.length} items`)

// commonParent is the place all items come from, or undefined when they come from more than one place.
export function commonParent(parents: string[]): string | undefined {
  return parents.length > 0 && parents.every((p) => p === parents[0]) ? parents[0] : undefined
}
