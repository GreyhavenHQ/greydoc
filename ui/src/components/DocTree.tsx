import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Link2,
  ListCollapse,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Presentation,
  Share2,
  Trash2,
  Users,
} from 'lucide-react'
import { MoveDialog } from '@/components/MoveDialog'
import { useMoveDrop } from '@/components/MoveDrop'
import { NameDialog, type NameDialogState } from '@/components/NameDialog'
import { PointMenu, type MenuEntry } from '@/components/PointMenu'
import { ShareDialog } from '@/components/ShareDialog'
import { api, atLeast, duplicateNote, noteTitle, type FolderView, type Note } from '@/lib/api'
import { dragItems, endDrag, itemsLabel, startDrag, useDragItems } from '@/lib/dragMove'
import { useMe } from '@/lib/me'
import { notifyTreeChanged, onTreeChanged } from '@/lib/sidebar'
import {
  dropTarget,
  expandable,
  flatten,
  focusable,
  folderRowKey,
  guideOffsets,
  indentCss,
  indentPx,
  keyMove,
  nodeOf,
  noteRowKey,
  rootRowKey,
  rowLabel,
  typeAhead,
  type RootKey,
  type Row,
  type TreeData,
} from '@/lib/tree'
import { cn } from '@/lib/utils'

// TreeSelection is the item the page shows. Its row is highlighted.
export interface TreeSelection {
  root?: RootKey
  folder?: string
  note?: string
}

// TreeReveal opens a root and a folder path, top first, so the selected row is in view.
export interface TreeReveal {
  root: RootKey
  path: string[]
}

export interface DocTreeProps {
  selected?: TreeSelection
  reveal?: TreeReveal
  // onNavigate runs after a row opens a page, so the drawer on narrow screens can close.
  onNavigate?: () => void
}

const openKey = 'greydoc.tree.open'

// cache keeps the loaded nodes across pages, so the tree shows at once on the next page and loads again behind it.
let cache: Record<string, TreeData | undefined> = {}
const emptyNode: TreeData = { folders: [], notes: [], more: false }

function loadOpen(): Set<string> {
  try {
    const v = localStorage.getItem(openKey)
    return new Set(v ? (JSON.parse(v) as string[]) : ['mine', 'shared'])
  } catch {
    return new Set(['mine', 'shared'])
  }
}

// openDelay is how long a dragged item rests on a closed folder before the folder opens.
const openDelay = 600

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

const hrefOf = (r: Row) =>
  r.kind === 'root' ? (r.node === 'mine' ? '/' : '/?scope=shared') : r.kind === 'folder' ? '/f/' + r.folder.id : r.kind === 'note' ? '/n/' + r.note.alias : ''

// parentHref is where the page goes when the item it shows moves to the trash.
const parentHref = (parentKey?: string) =>
  !parentKey || parentKey === rootRowKey('mine') ? '/' : parentKey === rootRowKey('shared') ? '/?scope=shared' : '/f/' + parentKey.slice(2)

// DocTree shows My documents and Shared with me as a tree of folders and documents.
// A click on a chevron opens or closes a node, a click on a name opens the item, and a right click opens its menu.
export function DocTree({ selected, reveal, onNavigate }: DocTreeProps) {
  const { me } = useMe()
  const navigate = useNavigate()
  const local = !!me?.local_mode
  const [open, setOpen] = useState(loadOpen)
  const [data, setData] = useState<Record<string, TreeData | undefined>>(() => cache)
  const [focus, setFocus] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null)
  const [moveItems, setMoveItems] = useState<{ notes: string[]; folders: string[] } | null>(null)
  const [share, setShare] = useState<{ alias?: string; folderId?: string; isOwner: boolean } | null>(null)
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null)
  // Drag and drop: the items that a drag from the tree or the list carries, and the row they would land in.
  const drag = useDragItems()
  const [overKey, setOverKey] = useState('')
  const openTimer = useRef<{ key: string; id: number } | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const inflight = useRef(new Set<string>())
  const typed = useRef({ text: '', at: 0 })
  const openRef = useRef(open)
  openRef.current = open
  const dataRef = useRef(data)
  dataRef.current = data

  useEffect(() => {
    try {
      localStorage.setItem(openKey, JSON.stringify([...open].slice(-300)))
    } catch {
      // Without storage the tree forgets open folders on reload.
    }
  }, [open])

  const roots = useMemo<{ node: RootKey; label: string }[]>(
    () =>
      local
        ? [{ node: 'mine', label: 'Documents' }]
        : [
            { node: 'mine', label: 'My documents' },
            { node: 'shared', label: 'Shared with me' },
          ],
    [local],
  )
  const { rows, missing } = useMemo(() => flatten(roots, open, data), [roots, open, data])

  // latest numbers the first-page loads of each node. A load that a newer one passed while it ran is dropped, so an
  // old answer does not bring back an item that moved away.
  const latest = useRef(new Map<string, number>())
  const seq = useRef(0)
  const fetchNode = useCallback(async (node: string, offset = 0) => {
    const n = ++seq.current
    if (offset === 0) latest.current.set(node, n)
    const r = await api.get<TreeData>(`/api/tree?parent=${encodeURIComponent(node)}&offset=${offset}`)
    if ((latest.current.get(node) ?? 0) > n) return
    setData((cur) => {
      const prev = cur[node]
      if (offset === 0 || !prev) return { ...cur, [node]: r }
      const seen = new Set(prev.notes.map((n) => n.id))
      return { ...cur, [node]: { folders: prev.folders, notes: [...prev.notes, ...r.notes.filter((n) => !seen.has(n.id))], more: r.more } }
    })
  }, [])

  const load = useCallback(
    (node: string, offset = 0) => {
      const k = node + '@' + offset
      if (inflight.current.has(k)) return
      inflight.current.add(k)
      fetchNode(node, offset)
        // A folder that went away or closed to the viewer shows as empty. Its parent drops it on the next load.
        .catch(() => setData((cur) => ({ ...cur, [node]: cur[node] ?? emptyNode })))
        .finally(() => inflight.current.delete(k))
    },
    [fetchNode],
  )

  useEffect(() => {
    for (const node of missing) load(node)
  }, [missing, load])

  useEffect(() => {
    cache = data
  }, [data])

  // On a new page and after a change anywhere on the page, open nodes load again in place. Closed nodes load when they open.
  useEffect(() => {
    const reload = () => {
      const keys = Object.keys(dataRef.current).filter((k) => openRef.current.has(k))
      setData((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => openRef.current.has(k))))
      for (const k of keys) fetchNode(k).catch(() => setData((cur) => ({ ...cur, [k]: emptyNode })))
    }
    reload()
    return onTreeChanged(reload)
  }, [fetchNode])

  const revealKey = reveal ? [reveal.root, ...reveal.path].join('/') : ''
  useEffect(() => {
    if (!revealKey) return
    const ids = revealKey.split('/')
    setOpen((cur) => (ids.every((id) => cur.has(id)) ? cur : new Set([...cur, ...ids])))
  }, [revealKey])

  const selectedKey = selected?.note ? noteRowKey(selected.note) : selected?.folder ? folderRowKey(selected.folder) : selected?.root ? rootRowKey(selected.root) : ''
  const has = (key: string) => rows.some((r) => r.key === key && focusable(r))
  // tabKey is the one row in the tab order: the focused row, else the selected row, else the first.
  const tabKey = has(focus) ? focus : has(selectedKey) ? selectedKey : (rows[0]?.key ?? '')

  const rowEl = (key: string) => treeRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)
  const scrolledFor = useRef('')
  useEffect(() => {
    if (!selectedKey || scrolledFor.current === selectedKey) return
    const el = rowEl(selectedKey)
    if (!el) return
    scrolledFor.current = selectedKey
    el.scrollIntoView({ block: 'nearest' })
  }, [selectedKey, rows])

  const focusRow = (key: string) => {
    setFocus(key)
    requestAnimationFrame(() => rowEl(key)?.focus())
  }
  const setNodeOpen = (node: string, on: boolean) =>
    setOpen((cur) => {
      if (cur.has(node) === on) return cur
      const next = new Set(cur)
      if (on) next.add(node)
      else next.delete(node)
      return next
    })
  const toggle = (node: string) => setNodeOpen(node, !openRef.current.has(node))
  const go = (href: string) => {
    navigate(href)
    onNavigate?.()
  }
  const activate = (r: Row) => {
    if (r.kind === 'more') load(r.node, data[r.node]?.notes.length ?? 0)
    else if (hrefOf(r)) go(hrefOf(r))
  }

  // Actions. Each one ends with notifyTreeChanged, so this tree and the document list load again.
  const owns = (ownerId?: string) => local || (!!ownerId && ownerId === me?.id)
  const copyLink = (path: string) =>
    navigator.clipboard.writeText(location.origin + path).then(
      () => toast.success('Link copied'),
      () => toast.error('Could not copy the link'),
    )
  const newFolder = (parent: string) =>
    setNameDialog({
      title: 'New folder',
      value: '',
      submit: async (name) => {
        await api.post('/api/folders', { name, parent })
        setNodeOpen(parent || 'mine', true)
        notifyTreeChanged()
      },
    })
  const renameFolder = (id: string, current: string) =>
    setNameDialog({
      title: 'Rename folder',
      value: current,
      submit: async (name) => {
        await api.patch('/api/folders/' + id, { name })
        notifyTreeChanged()
      },
    })
  const duplicate = async (alias: string) => {
    try {
      const copy = await duplicateNote(alias)
      toast.success('Duplicated')
      notifyTreeChanged()
      go('/n/' + copy.alias)
    } catch (e) {
      toast.error(message(e))
    }
  }
  const togglePin = async (n: { alias: string; pinned: boolean }) => {
    try {
      if (n.pinned) await api.del('/api/notes/' + n.alias + '/pin')
      else await api.put('/api/notes/' + n.alias + '/pin')
      notifyTreeChanged()
    } catch (e) {
      toast.error(message(e))
    }
  }
  const trashNote = async (r: Extract<Row, { kind: 'note' }>) => {
    if (!confirm(`Move “${noteTitle(r.note)}” to the trash?`)) return
    try {
      await api.del('/api/notes/' + r.note.alias)
      toast.success('Moved to the trash')
      if (selected?.note === r.note.id) go(parentHref(r.parent))
      notifyTreeChanged()
    } catch (e) {
      toast.error(message(e))
    }
  }
  const trashFolder = async (r: Extract<Row, { kind: 'folder' }>) => {
    if (!confirm(`Move “${r.folder.name}” and everything in it that you own to the trash?`)) return
    try {
      const res = await api.del<{ moved_out: number }>('/api/folders/' + r.folder.id)
      toast.success(res.moved_out ? `Moved to the trash. ${res.moved_out} document(s) of other people went back to their owners.` : 'Moved to the trash')
      // The page shows the folder or something inside it.
      if (selected?.folder === r.folder.id || reveal?.path.includes(r.folder.id)) go(parentHref(r.parent))
      notifyTreeChanged()
    } catch (e) {
      toast.error(message(e))
    }
  }
  const collapseAll = () => setOpen(new Set(roots.map((r) => r.node)))

  // Only the owner moves an item, as in the Move dialog.
  const canDrag = (r: Row) => (r.kind === 'note' && owns(r.note.owner_id)) || (r.kind === 'folder' && owns(r.folder.owner_id))
  const stopOpenTimer = () => {
    if (openTimer.current) clearTimeout(openTimer.current.id)
    openTimer.current = null
  }
  // A closed folder opens when a dragged item rests on it, so the item can go deeper.
  const armOpen = (r: Row) => {
    const node = nodeOf(r)
    if (!node || !expandable(r) || open.has(node)) return stopOpenTimer()
    if (openTimer.current?.key === r.key) return
    stopOpenTimer()
    openTimer.current = { key: r.key, id: window.setTimeout(() => setNodeOpen(node, true), openDelay) }
  }
  const clearOver = () => {
    setOverKey('')
    stopOpenTimer()
  }
  // A drag that ends anywhere, in the tree or in the list, clears the drop place.
  useEffect(() => {
    if (!drag) clearOver()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag])
  // The destination opens after the move, so the moved items are in view.
  const moveDrop = useMoveDrop((to) => setNodeOpen(to || 'mine', true))

  // groups joins groups of entries with a line between them and leaves out empty groups.
  const groups = (...gs: (MenuEntry | false)[][]): MenuEntry[] =>
    gs
      .map((g) => g.filter((e): e is MenuEntry => !!e))
      .filter((g) => g.length > 0)
      .flatMap((g, i) => g.map((e, j) => ({ ...e, separated: i > 0 && j === 0 })))

  const menuEntries = (r: Row): MenuEntry[] => {
    switch (r.kind) {
      case 'root':
        return groups(
          [{ label: 'Open', icon: r.node === 'mine' ? <HardDrive /> : <Users />, onSelect: () => go(hrefOf(r)) }],
          r.node === 'mine'
            ? [
                { label: 'New document', icon: <FilePlus />, onSelect: () => go('/new') },
                { label: 'New folder', icon: <FolderPlus />, onSelect: () => newFolder('') },
              ]
            : [],
          [{ label: 'Collapse all folders', icon: <ListCollapse />, onSelect: collapseAll }],
        )
      case 'folder': {
        const f = r.folder
        const write = atLeast(f.level, 'write')
        const mine = owns(f.owner_id)
        return groups(
          [
            { label: 'Open', icon: <Folder />, onSelect: () => go(hrefOf(r)) },
            expandable(r) && { label: open.has(f.id) ? 'Collapse' : 'Expand', icon: <FolderOpen />, onSelect: () => toggle(f.id) },
          ],
          [
            write && { label: 'New document here', icon: <FilePlus />, onSelect: () => go('/new?folder=' + f.id) },
            write && { label: 'New folder here', icon: <FolderPlus />, onSelect: () => newFolder(f.id) },
          ],
          [
            { label: 'Copy link', icon: <Link2 />, onSelect: () => void copyLink(hrefOf(r)) },
            !local && { label: 'Share…', icon: <Share2 />, onSelect: () => setShare({ folderId: f.id, isOwner: mine }) },
            write && { label: 'Rename…', icon: <Pencil />, onSelect: () => renameFolder(f.id, f.name) },
            mine && { label: 'Move…', icon: <FolderInput />, onSelect: () => setMoveItems({ notes: [], folders: [f.id] }) },
          ],
          [mine && { label: 'Move to trash', icon: <Trash2 />, onSelect: () => void trashFolder(r), destructive: true }],
        )
      }
      case 'note': {
        const n = r.note
        const mine = owns(n.owner_id)
        return groups(
          [
            { label: 'Open', icon: <FileText />, onSelect: () => go(hrefOf(r)) },
            { label: 'Open in a new tab', icon: <ExternalLink />, onSelect: () => window.open(hrefOf(r), '_blank') },
            n.slides && { label: 'Present', icon: <Presentation />, onSelect: () => window.open('/p/' + n.alias, '_blank') },
          ],
          [
            { label: 'Copy link', icon: <Link2 />, onSelect: () => void copyLink(hrefOf(r)) },
            { label: 'Duplicate', icon: <Copy />, onSelect: () => void duplicate(n.alias) },
            !local && { label: 'Share…', icon: <Share2 />, onSelect: () => setShare({ alias: n.alias, isOwner: mine }) },
            { label: n.pinned ? 'Unpin' : 'Pin', icon: n.pinned ? <PinOff /> : <Pin />, onSelect: () => void togglePin(n) },
            mine && { label: 'Move…', icon: <FolderInput />, onSelect: () => setMoveItems({ notes: [n.alias], folders: [] }) },
          ],
          [mine && { label: 'Move to trash', icon: <Trash2 />, onSelect: () => void trashNote(r), destructive: true }],
        )
      }
      default:
        return []
    }
  }

  const openMenuAt = (r: Row, x: number, y: number) => {
    if (menuEntries(r).length === 0) return
    setFocus(r.key)
    setMenu({ x, y, row: r })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const row = rows.find((r) => r.key === tabKey)
    if (!row) return
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      const rc = rowEl(row.key)?.getBoundingClientRect()
      if (rc) openMenuAt(row, rc.left + 24, rc.bottom)
      return
    }
    const m = keyMove(rows, tabKey, e.key, open)
    if (m) {
      e.preventDefault()
      if ('focus' in m) focusRow(m.focus)
      else if ('toggle' in m) toggle(m.toggle)
      else activate(row)
      return
    }
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now()
      const t = typed.current
      t.text = now - t.at < 700 ? t.text + e.key : e.key
      t.at = now
      const k = typeAhead(rows, tabKey, t.text)
      if (k) {
        e.preventDefault()
        focusRow(k)
      }
    }
  }

  return (
    <>
      <div
        ref={treeRef}
        role="tree"
        aria-label="Documents"
        className="flex flex-col gap-px p-2"
        onKeyDown={onKeyDown}
        onDragLeave={(e) => {
          // Chrome fires dragleave without relatedTarget each time the pointer crosses into a child element.
          // Only a pointer outside the tree's box clears the drop place.
          const b = e.currentTarget.getBoundingClientRect()
          if (e.clientX <= b.left || e.clientX >= b.right || e.clientY <= b.top || e.clientY >= b.bottom) {
            clearOver()
          }
        }}
        data-testid="doc-tree"
      >
        {rows.map((r) => {
          const pad = { paddingLeft: indentCss(indentPx(r.depth)) }
          if (r.kind === 'status') {
            return (
              <div key={r.key} role="none" className="relative flex h-7 shrink-0 items-center text-xs text-muted-foreground" style={pad}>
                <Guides depth={r.depth} />
                <span className="truncate pl-6.5">{r.text}</span>
              </div>
            )
          }
          const label = rowLabel(r)
          const node = nodeOf(r)
          const canOpen = expandable(r)
          const isOpen = !!node && open.has(node)
          const sel = r.key === selectedKey
          const owner = r.parent === rootRowKey('shared') ? (r.kind === 'folder' ? r.folder.owner : r.kind === 'note' ? r.note.owner : '') : ''
          return (
            <div
              key={r.key}
              role="treeitem"
              aria-label={label}
              data-row={r.key}
              aria-level={r.depth + 1}
              aria-expanded={canOpen ? isOpen : undefined}
              aria-selected={sel}
              tabIndex={r.key === tabKey ? 0 : -1}
              onFocus={() => setFocus(r.key)}
              onContextMenu={(e) => {
                e.preventDefault()
                openMenuAt(r, e.clientX, e.clientY)
              }}
              draggable={canDrag(r)}
              onDragStart={(e) => {
                if (!canDrag(r)) return
                startDrag(e, {
                  notes: r.kind === 'note' ? [r.note.alias] : [],
                  folders: r.kind === 'folder' ? [r.folder.id] : [],
                  keys: [r.key],
                  parent: r.parent,
                  label: itemsLabel([label]),
                }, [label])
              }}
              onDragEnd={endDrag}
              onDragOver={(e) => {
                const src = dragItems()
                if (!src) return
                e.stopPropagation()
                const t = dropTarget(rows, src, r)
                armOpen(r)
                if (!t) {
                  e.dataTransfer.dropEffect = 'none'
                  setOverKey('')
                  return
                }
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setOverKey(t.row.key)
              }}
              onDrop={(e) => {
                const src = dragItems()
                const t = src && dropTarget(rows, src, r)
                endDrag()
                if (!src || !t) return
                e.preventDefault()
                e.stopPropagation()
                void moveDrop.drop(src, t.to, rowLabel(t.row))
              }}
              data-drop-over={overKey === r.key || undefined}
              className={cn(
                'group relative flex h-7 shrink-0 items-center gap-1 rounded-md pr-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
                sel ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted',
                r.kind === 'root' && 'mt-2 font-medium first:mt-0',
                drag?.keys.includes(r.key) && 'opacity-50',
                overKey === r.key && 'bg-primary/15 ring-1 ring-primary/60',
              )}
              style={pad}
            >
              <Guides depth={r.depth} />
              {r.kind === 'more' ? (
                // The whole row loads the next page, by click or Enter. It is not a button of its own.
                <span className="ml-6 flex-1 cursor-pointer text-xs text-muted-foreground hover:text-foreground" onClick={() => activate(r)}>
                  Show more
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={isOpen ? 'Collapse ' + label : 'Expand ' + label}
                    className={cn('flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground', !canOpen && 'invisible')}
                    onClick={() => node && toggle(node)}
                  >
                    <ChevronRight className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
                  </button>
                  <Link to={hrefOf(r)} tabIndex={-1} draggable={false} onClick={() => onNavigate?.()} className="flex min-w-0 flex-1 items-center gap-1.5" title={label}>
                    <RowIcon row={r} open={isOpen} />
                    <span className="truncate">{label}</span>
                    {owner && <span className="ml-auto truncate pl-1 text-xs font-normal text-muted-foreground">{owner}</span>}
                  </Link>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={'Actions for ' + label}
                    // The button floats over the end of the name on hover, so it takes no width from deep rows. Touch
                    // screens have no hover, so it shows there at all times (touch-show).
                    className="absolute right-1 rounded bg-background p-0.5 text-muted-foreground opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100 hover:text-foreground touch-show"
                    onClick={(e) => {
                      const rc = e.currentTarget.getBoundingClientRect()
                      openMenuAt(r, rc.left, rc.bottom + 4)
                    }}
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </>
              )}
            </div>
          )
        })}
      </div>
      {menu && (
        <PointMenu
          x={menu.x}
          y={menu.y}
          entries={menuEntries(menu.row)}
          onClose={() => setMenu(null)}
          // The focus goes back to the row, unless an action opened a dialog that took it.
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            const key = menu.row.key
            requestAnimationFrame(() => {
              const a = document.activeElement
              if (!a || a === document.body) rowEl(key)?.focus()
            })
          }}
          testId="tree-menu"
        />
      )}
      <MoveDialog
        open={!!moveItems}
        onOpenChange={(o) => !o && setMoveItems(null)}
        notes={moveItems?.notes ?? noItems}
        folders={moveItems?.folders ?? noItems}
        onMoved={notifyTreeChanged}
      />
      {share && (
        <ShareDialog
          alias={share.alias}
          folderId={share.folderId}
          isOwner={share.isOwner}
          open
          onOpenChange={(o) => {
            if (o) return
            setShare(null)
            notifyTreeChanged()
          }}
        />
      )}
      <NameDialog state={nameDialog} onClose={() => setNameDialog(null)} />
      {moveDrop.dialog}
    </>
  )
}

const noItems: string[] = []

// Guides draws one thin vertical line per level above the row, under the chevrons of its folders.
function Guides({ depth }: { depth: number }) {
  return guideOffsets(depth).map((px) => (
    <span key={px} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ left: `calc(${indentCss(px)} + 10px)` }} />
  ))
}

function RowIcon({ row, open }: { row: Row; open: boolean }) {
  const cls = 'size-4 shrink-0 text-muted-foreground'
  switch (row.kind) {
    case 'root':
      return row.node === 'mine' ? <HardDrive className={cls} /> : <Users className={cls} />
    case 'folder':
      return open ? <FolderOpen className={cls} /> : <Folder className={cn(cls, 'fill-muted-foreground/20')} />
    case 'note':
      return row.note.slides ? <Presentation className={cls} /> : <FileText className={cls} />
    default:
      return null
  }
}

// useNoteTreeTarget finds the row of an open document: the root and folder path to open, and the row to highlight.
export function useNoteTreeTarget(note: Pick<Note, 'id' | 'owner' | 'folder'> | null): { selected?: TreeSelection; reveal?: TreeReveal } {
  const { me } = useMe()
  const [path, setPath] = useState<{ folder: string; reveal: TreeReveal } | null>(null)
  const folderId = note?.folder?.id ?? ''
  const local = !!me?.local_mode
  useEffect(() => {
    if (!folderId) return
    let live = true
    api
      .get<FolderView>('/api/folders/' + folderId)
      .then((v) => {
        if (!live) return
        const root: RootKey = local || v.root_owner_id === me?.id ? 'mine' : 'shared'
        setPath({ folder: folderId, reveal: { root, path: [...v.path.map((p) => p.id), v.folder.id] } })
      })
      .catch(() => live && setPath(null))
    return () => {
      live = false
    }
  }, [folderId, local, me?.id])
  if (!note) return {}
  const selected = { note: note.id }
  if (folderId) return { selected, reveal: path?.folder === folderId ? path.reveal : undefined }
  return { selected, reveal: { root: local || note.owner?.id === me?.id ? 'mine' : 'shared', path: [] } }
}
