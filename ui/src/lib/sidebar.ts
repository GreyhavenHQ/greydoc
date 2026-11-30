import { useSyncExternalStore } from 'react'

// The sidebar state is shared by the pages that show the document tree and kept across reloads.
export const sidebarMinWidth = 200
export const sidebarMaxWidth = 440
const defaultWidth = 264
const storageKey = 'greydoc.sidebar'

interface SidebarState {
  // open shows the sidebar on wide screens.
  open: boolean
  width: number
  // sheet shows the tree as a drawer on narrow screens.
  sheet: boolean
}

const clampWidth = (w: number) => Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, Math.round(w)))

function load(): SidebarState {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as { open?: boolean; width?: number }
    return { open: v.open !== false, width: clampWidth(Number(v.width) || defaultWidth), sheet: false }
  } catch {
    return { open: true, width: defaultWidth, sheet: false }
  }
}

let state = load()
const listeners = new Set<() => void>()

export function setSidebar(patch: Partial<SidebarState>) {
  state = { ...state, ...patch, width: clampWidth(patch.width ?? state.width) }
  try {
    localStorage.setItem(storageKey, JSON.stringify({ open: state.open, width: state.width }))
  } catch {
    // Without storage the sidebar still works for this page.
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useSidebar = () => useSyncExternalStore(subscribe, () => state)

// toggleSidebar hides or shows the sidebar on wide screens, and opens or closes the drawer on narrow ones.
export function toggleSidebar() {
  if (window.matchMedia('(min-width: 768px)').matches) setSidebar({ open: !state.open })
  else setSidebar({ sheet: !state.sheet })
}

const treeEvent = 'greydoc:tree-changed'

// notifyTreeChanged tells the document tree and the document list to load again after a create, move, rename or trash.
export function notifyTreeChanged() {
  window.dispatchEvent(new Event(treeEvent))
}

export function onTreeChanged(fn: () => void) {
  window.addEventListener(treeEvent, fn)
  return () => window.removeEventListener(treeEvent, fn)
}
