import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  FileUp,
  Folder,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Presentation,
  Search,
  Share2,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { AppHeader } from '@/components/AppHeader'
import { MoveDialog } from '@/components/MoveDialog'
import { useMoveDrop } from '@/components/MoveDrop'
import { ShareDialog } from '@/components/ShareDialog'
import { NameDialog, type NameDialogState } from '@/components/NameDialog'
import { PointMenu, type MenuEntry } from '@/components/PointMenu'
import { PageThumb } from '@/components/PageThumb'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { DocSidebar } from '@/components/DocSidebar'
import type { TreeReveal, TreeSelection } from '@/components/DocTree'
import { SignInCard } from '@/pages/Login'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { api, atLeast, duplicateNote, gridOn, noteTitle, treeOn, setPrefs, type FolderSummary, type FolderView, type GroupRef, type NoteSummary, type TagCount } from '@/lib/api'
import { folderKey, noteKey, splitSelection } from '@/lib/folders'
import { useMe } from '@/lib/me'
import { importFiles, isImportable } from '@/lib/importNotes'
import { placeAfterPin } from '@/lib/notesOrder'
import { relativeTime } from '@/lib/time'
import { PersonAvatar } from '@/components/PersonAvatar'
import { notifyTreeChanged, onTreeChanged } from '@/lib/sidebar'
import { commonParent, dragItems, endDrag, itemsLabel, startDrag, useDragItems, type DragItems } from '@/lib/dragMove'
import { folderRowKey, noteRowKey, rootRowKey } from '@/lib/tree'
import { cn } from '@/lib/utils'

type Scope = 'recent' | 'mine' | 'shared' | 'all'

type MenuTarget = { kind: 'note'; note: NoteSummary } | { kind: 'folder'; folder: FolderSummary }

// DragAttrs make an element a drag source or a drop place of a move.
type DragAttrs = React.HTMLAttributes<HTMLElement> & { 'data-move-over'?: boolean }

// treeKey is the tree row key of an item. Drags carry these keys, so the tree and the list read the same drag.
const treeKey = (t: MenuTarget) => (t.kind === 'note' ? noteRowKey(t.note.id) : folderRowKey(t.folder.id))
const itemName = (t: MenuTarget) => (t.kind === 'note' ? noteTitle(t.note) : t.folder.name)

const noItems: string[] = []

// pageSize is how many documents one request of the list loads.
const pageSize = 50

const scopeTitles: Record<Scope, string> = { recent: 'Recent', mine: 'My documents', shared: 'Shared with me', all: 'All documents' }

type Layout = 'list' | 'grid'

export default function Home() {
  const { me, reload: reloadMe } = useMe()
  const { folderId: urlFolderId } = useParams()
  const [params, setParams] = useSearchParams()
  const urlScope: Scope = (params.get('scope') as Scope) || 'mine'
  const tag = params.get('tag') ?? ''
  const [query, setQuery] = useState(params.get('q') ?? '')
  const [notes, setNotes] = useState<NoteSummary[] | null>(null)
  const [folders, setFolders] = useState<FolderSummary[]>([])
  const [view, setView] = useState<FolderView | null>(null)
  const [tags, setTags] = useState<TagCount[]>([])
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [moveItems, setMoveItems] = useState<{ notes: string[]; folders: string[] } | null>(null)
  const [share, setShare] = useState<{ alias?: string; folderId?: string; isOwner: boolean } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; target: MenuTarget } | null>(null)
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null)
  const navigate = useNavigate()
  // refresh loads the list and the document tree again. Changes made in the tree reach the list the same way.
  const refresh = notifyTreeChanged
  useEffect(() => onTreeChanged(() => setReload((n) => n + 1)), [])
  const local = !!me?.local_mode
  // layout is list (rows) or grid (folder tiles and document cards). It is stored on the account.
  // The grid is off until the user turns it on in Settings, and the list shows meanwhile.
  const prefLayout = me?.prefs?.list_view
  const [chosenLayout, setLayoutState] = useState<Layout>(prefLayout ?? 'list')
  const gridAllowed = gridOn(me)
  // Moves by drag come with the document tree and are off while it is off. Links then drag their address, as before.
  const moves = treeOn(me)
  const layout: Layout = gridAllowed ? chosenLayout : 'list'
  useEffect(() => {
    if (prefLayout) setLayoutState(prefLayout)
  }, [prefLayout])
  const setLayout = (l: Layout) => {
    setLayoutState(l)
    setPrefs({ list_view: l }).then(reloadMe, (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
  }

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  const q = params.get('q') ?? ''
  const group = params.get('group') ?? ''
  const [groupInfo, setGroupInfo] = useState<GroupRef | null>(null)
  const urlFlat = !!(q || tag || group)
  // pageQuery is the /api/notes query of the current view. Pages add limit and offset to it.
  const pageQuery = useMemo(() => {
    const sp: Record<string, string> = {}
    if (urlFlat) {
      sp.scope = 'all'
      if (tag) sp.tag = tag
      if (q) sp.q = q
      if (group) sp.group = group
    } else if (urlFolderId) {
      Object.assign(sp, { scope: 'all', folder: urlFolderId })
    } else if (urlScope === 'mine') {
      Object.assign(sp, { scope: local ? 'all' : 'mine', folder: 'root' })
    } else if (urlScope === 'shared') {
      Object.assign(sp, { scope: 'shared', folder: 'root' })
    } else {
      sp.scope = urlScope
    }
    // The cards of the grid show the start of each document.
    if (layout === 'grid') sp.preview = '1'
    return new URLSearchParams(sp).toString()
  }, [urlFlat, tag, q, group, urlFolderId, urlScope, local, layout])
  // shown is the view on screen. It changes together with its data, so the old view stays until the new one is ready.
  const [shown, setShown] = useState<{ folderId?: string; scope: Scope; flat: boolean }>({ folderId: urlFolderId, scope: urlScope, flat: urlFlat })
  const [loading, setLoading] = useState(false)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!loading) {
      setSlow(false)
      return
    }
    const t = setTimeout(() => setSlow(true), 200)
    return () => clearTimeout(t)
  }, [loading])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  // generation drops pages that arrive after the view changed.
  const generation = useRef(0)
  const page = (offset: number) => api.get<{ notes: NoteSummary[]; group?: GroupRef }>(`/api/notes?${pageQuery}&limit=${pageSize}&offset=${offset}`)

  useEffect(() => {
    if (!me?.authenticated) return
    const gen = ++generation.current
    const next = { folderId: urlFolderId, scope: urlScope, flat: urlFlat }
    setLoading(true)
    const folderList: Promise<{ children: FolderSummary[]; view: FolderView | null }> = urlFlat
      ? Promise.resolve({ children: [], view: null })
      : urlFolderId
        ? api.get<FolderView>('/api/folders/' + urlFolderId).then((v) => ({ children: v.children, view: v }))
        : urlScope === 'mine' || urlScope === 'shared'
          ? api.get<{ folders: FolderSummary[] }>('/api/folders?scope=' + urlScope).then((r) => ({ children: r.folders, view: null }))
          : Promise.resolve({ children: [], view: null })
    Promise.all([folderList, page(0)]).then(
      ([fs, r]) => {
        if (gen !== generation.current) return
        const ns = r.notes
        setGroupInfo(r.group ?? null)
        setShown(next)
        setView(fs.view)
        setFolders(fs.children)
        setNotes(ns)
        setHasMore(ns.length === pageSize)
        setSelected(new Set())
        setLoading(false)
      },
      (e: unknown) => {
        if (gen !== generation.current) return
        toast.error(e instanceof Error ? e.message : String(e))
        setShown(next)
        setView(null)
        setFolders([])
        setNotes([])
        setHasMore(false)
        setSelected(new Set())
        setLoading(false)
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, pageQuery, reload])
  const { folderId, scope, flat } = shown

  const loadMore = async () => {
    if (loadingMore || !hasMore || !notes) return
    const gen = generation.current
    setLoadingMore(true)
    try {
      const more = (await page(notes.length)).notes
      if (gen !== generation.current) return
      setNotes((cur) => {
        const seen = new Set((cur ?? []).map((n) => n.id))
        return [...(cur ?? []), ...more.filter((n) => !seen.has(n.id))]
      })
      setHasMore(more.length === pageSize)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingMore(false)
    }
  }
  const sentinel = useRef<HTMLDivElement>(null)
  const loadMoreRef = useRef(loadMore)
  loadMoreRef.current = loadMore
  useEffect(() => {
    const el = sentinel.current
    if (!el || !hasMore) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMoreRef.current()
    }, { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, notes])

  useEffect(() => {
    if (!me?.authenticated) return
    api.get<{ tags: TagCount[] }>('/api/tags').then((r) => setTags(r.tags))
  }, [me, reload])

  useEffect(() => {
    const t = setTimeout(() => {
      if (query !== q) update({ q: query })
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  const togglePin = async (n: NoteSummary) => {
    if (n.pinned) await api.del('/api/notes/' + n.alias + '/pin')
    else await api.put('/api/notes/' + n.alias + '/pin')
    const mode = q ? 'search' : recent ? 'recent' : 'index'
    setNotes((ns) => ns && placeAfterPin(ns, n.id, !n.pinned, mode, hasMore))
  }

  const duplicate = async (alias: string) => {
    try {
      const copy = await duplicateNote(alias)
      toast.success('Duplicated')
      navigate('/n/' + copy.alias)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  const toggleSelected = (key: string) =>
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const folder = folderId && view?.folder.id === folderId ? view : null
  const canWrite = folder ? atLeast(folder.level, 'write') : true
  const isFolderOwner = folder ? folder.level === 'full' : false
  const drop = useDropImport({
    // Drops land in a place on screen: My documents or an open folder. Other views list documents from many places.
    enabled: !flat && (folderId ? !!folder : scope === 'mine'),
    folder: folder ? { id: folder.folder.id, name: folder.folder.name } : undefined,
    canWrite,
    rootLabel: local ? 'Documents' : scopeTitles.mine,
    onDone: refresh,
    open: (alias) => navigate('/n/' + alias),
  })
  const selection = useMemo(() => splitSelection(selected), [selected])
  // Drag and drop moves. The items that the viewer owns drag from the list and the grid. They drop on a folder row,
  // on a folder of the path, on the page (into the folder it shows), or on a folder of the tree.
  const drag = useDragItems()
  const moveDrop = useMoveDrop()
  const [moveOver, setMoveOver] = useState('')
  useEffect(() => {
    if (!drag) setMoveOver('')
  }, [drag])
  const scopes = useMemo<{ id: Scope; label: string }[]>(
    () =>
      local
        ? [
            { id: 'mine', label: 'Documents' },
            { id: 'recent', label: 'Recent' },
            { id: 'all', label: 'All documents' },
          ]
        : [
            { id: 'mine', label: 'My documents' },
            { id: 'shared', label: 'Shared with me' },
            { id: 'recent', label: 'Recent' },
            { id: 'all', label: 'All' },
          ],
    [local],
  )

  const createFolder = () =>
    setNameDialog({
      title: 'New folder',
      value: '',
      submit: async (name) => {
        const r = await api.post<{ folder: { id: string } }>('/api/folders', { name, parent: folder?.folder.id ?? '' })
        navigate('/f/' + r.folder.id)
        refresh()
      },
    })
  const renameFolder = (id: string, current: string) =>
    setNameDialog({
      title: 'Rename folder',
      value: current,
      submit: async (name) => {
        await api.patch('/api/folders/' + id, { name })
        refresh()
      },
    })
  const trashFolder = async () => {
    if (!folder || !confirm(`Move “${folder.folder.name}” and everything in it that you own to the trash?`)) return
    try {
      const r = await api.del<{ trashed: number; moved_out: number }>('/api/folders/' + folder.folder.id)
      toast.success(r.moved_out ? `Moved to the trash. ${r.moved_out} document(s) of other people went back to their owners.` : 'Moved to the trash')
      navigate(folder.path.length ? '/f/' + folder.path[folder.path.length - 1].id : sharedRoot ? '/?scope=shared' : '/')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }
  const trashItems = async (items: { notes: string[]; folders: string[] }, label: string) => {
    const n = items.notes.length + items.folders.length
    const what = n === 1 ? `“${label}”` : n + ' items'
    const extra = items.folders.length ? ' Folders take the documents you own inside them.' : ''
    if (!confirm(`Move ${what} to the trash?${extra}`)) return
    let failed = 0
    for (const alias of items.notes) await api.del('/api/notes/' + alias).catch(() => failed++)
    for (const id of items.folders) await api.del('/api/folders/' + id).catch(() => failed++)
    if (failed) toast.error(`${failed} item(s) could not move to the trash. Only their owner can do that.`)
    else toast.success('Moved to the trash')
    refresh()
  }
  const owns = (ownerId?: string) => local || (!!ownerId && ownerId === me?.id)
  const menuEntries = (t: MenuTarget): MenuEntry[] => {
    const key = t.kind === 'note' ? noteKey(t.note.alias) : folderKey(t.folder.id)
    if (selected.has(key) && selected.size > 1) {
      return [
        { label: `Move ${selected.size} items…`, icon: <FolderInput />, onSelect: () => setMoveItems(selection) },
        { label: `Move ${selected.size} items to trash`, icon: <Trash2 />, onSelect: () => void trashItems(selection, ''), destructive: true, separated: true },
      ]
    }
    if (t.kind === 'note') {
      const n = t.note
      const mine = owns(n.owner_id)
      const out: MenuEntry[] = [
        { label: 'Open', icon: <FileText />, onSelect: () => navigate('/n/' + n.alias) },
        { label: 'Open in a new tab', icon: <ExternalLink />, onSelect: () => window.open('/n/' + n.alias, '_blank') },
        { label: 'Duplicate', icon: <Copy />, onSelect: () => void duplicate(n.alias) },
      ]
      if (!local) out.push({ label: 'Share…', icon: <Share2 />, onSelect: () => setShare({ alias: n.alias, isOwner: mine }), separated: true })
      out.push({ label: n.pinned ? 'Unpin' : 'Pin', icon: n.pinned ? <PinOff /> : <Pin />, onSelect: () => void togglePin(n), separated: local })
      if (mine) {
        out.push({ label: 'Move…', icon: <FolderInput />, onSelect: () => setMoveItems({ notes: [n.alias], folders: [] }) })
        out.push({ label: 'Move to trash', icon: <Trash2 />, onSelect: () => void trashItems({ notes: [n.alias], folders: [] }, noteTitle(n)), destructive: true, separated: true })
      }
      return out
    }
    const f = t.folder
    const mine = owns(f.owner_id)
    const out: MenuEntry[] = [{ label: 'Open', icon: <Folder />, onSelect: () => navigate('/f/' + f.id) }]
    if (!local) out.push({ label: 'Share…', icon: <Share2 />, onSelect: () => setShare({ folderId: f.id, isOwner: mine }), separated: true })
    if (mine || canWrite) out.push({ label: 'Rename…', icon: <Pencil />, onSelect: () => renameFolder(f.id, f.name), separated: local })
    if (mine) {
      out.push({ label: 'Move…', icon: <FolderInput />, onSelect: () => setMoveItems({ notes: [], folders: [f.id] }) })
      out.push({ label: 'Move to trash', icon: <Trash2 />, onSelect: () => void trashItems({ notes: [], folders: [f.id] }, f.name), destructive: true, separated: true })
    }
    return out
  }

  // itemDrag makes a row drag the item, or all selected items when the row is selected.
  const itemDrag = (t: MenuTarget): DragAttrs => {
    if (!moves || !owns(t.kind === 'note' ? t.note.owner_id : t.folder.owner_id)) return {}
    return {
      draggable: true,
      onDragStart: (e) => {
        const key = t.kind === 'note' ? noteKey(t.note.alias) : folderKey(t.folder.id)
        const items: MenuTarget[] =
          selected.has(key) && selected.size > 1
            ? [
                ...folders.filter((f) => selected.has(folderKey(f.id))).map((f) => ({ kind: 'folder' as const, folder: f })),
                ...(notes ?? []).filter((n) => selected.has(noteKey(n.alias))).map((n) => ({ kind: 'note' as const, note: n })),
              ]
            : [t]
        if (items.some((i) => !owns(i.kind === 'note' ? i.note.owner_id : i.folder.owner_id))) {
          e.preventDefault()
          toast.error('Only the owner can move an item. Clear the items of other people from the selection.')
          return
        }
        // The place of an item is its folder. A folder view lists only its own items.
        const parentOf = (i: MenuTarget) => {
          const id = (i.kind === 'note' ? i.note.folder_id : i.folder.parent_id) || (!flat && folderId) || ''
          return id ? folderRowKey(id) : rootRowKey('mine')
        }
        startDrag(e, {
          notes: items.flatMap((i) => (i.kind === 'note' ? [i.note.alias] : [])),
          folders: items.flatMap((i) => (i.kind === 'folder' ? [i.folder.id] : [])),
          keys: items.map(treeKey),
          parent: commonParent(items.map(parentOf)),
          label: itemsLabel(items.map(itemName)),
        }, items.map(itemName))
      },
      onDragEnd: endDrag,
    }
  }
  const dragged = (t: MenuTarget) => !!drag?.keys.includes(treeKey(t))
  // moveTarget makes an element a drop place for the folder to, empty for the top level. It refuses the place the items
  // already are and a folder into itself. The server refuses a drop that the viewer may not make.
  const moveTarget = (to: string, name: string, allowed: boolean): DragAttrs => {
    if (!moves) return {}
    const key = to ? folderRowKey(to) : rootRowKey('mine')
    const ok = (d: DragItems | null): d is DragItems => !!d && allowed && d.parent !== key && !d.keys.includes(key)
    return {
      onDragOver: (e) => {
        const d = dragItems()
        if (!d) return
        // The innermost place decides, so the page behind a refused folder row does not take the drop.
        e.stopPropagation()
        if (!ok(d)) {
          e.dataTransfer.dropEffect = 'none'
          if (moveOver) setMoveOver('')
          return
        }
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        if (moveOver !== key) setMoveOver(key)
      },
      onDragLeave: (e) => {
        // Chrome fires dragleave without relatedTarget each time the pointer crosses into a child element.
        const b = e.currentTarget.getBoundingClientRect()
        const out = e.clientX <= b.left || e.clientX >= b.right || e.clientY <= b.top || e.clientY >= b.bottom
        if (out && moveOver === key) setMoveOver('')
      },
      onDrop: (e) => {
        const d = dragItems()
        if (!ok(d)) return
        e.preventDefault()
        e.stopPropagation()
        endDrag()
        void moveDrop.drop(d, to, name)
      },
      'data-move-over': moveOver === key || undefined,
    }
  }

  if (me && !me.authenticated) return <SignInCard next="/" />

  const sharedRoot = !!folder && !local && folder.root_owner_id !== me?.id
  const rootLabel = sharedRoot ? scopeTitles.shared : local ? 'Documents' : scopeTitles.mine
  const rootLink = sharedRoot ? '/?scope=shared' : '/'
  const tab: Scope = urlFolderId ? (folderId ? (sharedRoot ? 'shared' : 'mine') : scope) : urlScope
  const recent = !flat && !folderId && scope === 'recent'
  const emptyText = flat
    ? group && !q && !tag
      ? 'None of the documents shared with this group is open to you.'
      : 'No documents match.'
    : folderId
      ? 'This folder is empty.'
      : scope === 'recent'
        ? 'Documents you open appear here.'
        : scope === 'shared'
          ? 'Nothing is shared with you yet.'
          : 'No documents yet.'
  const treeSelected: TreeSelection | undefined = urlFolderId
    ? { folder: urlFolderId }
    : !urlFlat && (urlScope === 'mine' || urlScope === 'shared')
      ? { root: urlScope }
      : undefined
  const treeReveal: TreeReveal | undefined = folder ? { root: sharedRoot ? 'shared' : 'mine', path: [...folder.path.map((p) => p.id), folder.folder.id] } : undefined
  const allKeys = [...folders.map((f) => folderKey(f.id)), ...(notes ?? []).map((n) => noteKey(n.alias))]
  const allSelected = allKeys.length > 0 && allKeys.every((k) => selected.has(k))
  // The page and its folder rows take drops where documents can be added: My documents, or a folder the viewer can edit.
  const listDrop = !flat && (folderId ? !!folder && canWrite : scope === 'mine')
  const pageDrop = moveTarget(folder ? folder.folder.id : '', folder ? folder.folder.name : rootLabel, listDrop)
  const crumbClass = (to: string) =>
    cn('rounded px-1 text-muted-foreground hover:text-foreground', moveOver === (to ? folderRowKey(to) : rootRowKey('mine')) && 'bg-primary/15 text-foreground ring-1 ring-primary/60')

  return (
    <div className="min-h-screen" {...drop.handlers}>
      {drop.over && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-end justify-center border-2 border-dashed border-primary/60 pb-10" data-testid="drop-overlay">
          <div className="flex flex-col items-center gap-2 rounded-xl border bg-card px-10 py-6 text-center shadow-lg">
            <FileUp className="size-8 text-primary" />
            <div className="font-medium">{drop.label}</div>
            <div className="text-sm text-muted-foreground">A greydoc .zip with its uploads, or a Markdown file</div>
          </div>
        </div>
      )}
      <AppHeader sidebar>
        <div className="relative ml-4 hidden max-w-md flex-1 sm:block">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, tags and text"
            className="pl-8"
            aria-label="Search documents"
          />
        </div>
        <div className="flex-1" />
        <Button size="sm" onClick={() => navigate(folder && canWrite ? '/new?folder=' + folder.folder.id : '/new')}>
          <Plus className="size-4" /> New document
        </Button>
      </AppHeader>
      {slow && <div className="fixed inset-x-0 top-12 z-30 h-0.5 animate-pulse bg-primary/70" data-testid="loading-bar" />}
      <div className="flex">
      <DocSidebar className="sticky top-12 h-[calc(100vh-3rem)] self-start" selected={treeSelected} reveal={treeReveal} />
      <main
        className={cn('mx-auto min-w-0 max-w-5xl flex-1 rounded-lg px-4 py-8 pb-24', pageDrop['data-move-over'] && 'bg-primary/5 ring-2 ring-primary/40 ring-inset')}
        data-testid="page-drop"
        {...pageDrop}
      >
        <div className="mb-6 flex flex-wrap items-center gap-3">
          {!flat ? (
            <>
              <Tabs value={tab} onValueChange={(v) => navigate(v === 'mine' ? '/' : '/?scope=' + v)}>
                <TabsList>
                  {scopes.map((sc) => (
                    <TabsTrigger key={sc.id} value={sc.id}>
                      {sc.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <div className="flex-1" />
              {!folderId && scope === 'mine' && (
                <Button size="sm" variant="outline" onClick={createFolder}>
                  <FolderPlus className="size-4" /> New folder
                </Button>
              )}
              {gridAllowed && <LayoutToggle layout={layout} onChange={setLayout} />}
            </>
          ) : (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Showing</span>
              {group && (
                <Badge variant="secondary" className="gap-1">
                  <Users className="size-3" />
                  {groupInfo?.name ?? 'group'}
                  <button aria-label="Clear group" onClick={() => update({ group: '' })}>
                    <X className="size-3" />
                  </button>
                </Badge>
              )}
              {tag && (
                <Badge variant="secondary" className="gap-1">
                  #{tag}
                  <button aria-label="Clear tag" onClick={() => update({ tag: '' })}>
                    <X className="size-3" />
                  </button>
                </Badge>
              )}
              {q && (
                <Badge variant="secondary" className="gap-1">
                  “{q}”
                  <button
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery('')
                      update({ q: '' })
                    }}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              )}
            </div>
          )}
          {flat && gridAllowed && <LayoutToggle layout={layout} onChange={setLayout} className="ml-auto" />}
        </div>

        {folderId && (
          <div className="mb-4 flex min-h-9 flex-wrap items-center gap-3">
            <nav aria-label="Folder path" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-lg" data-testid="breadcrumb">
              <Link to={rootLink} draggable={moves ? false : undefined} className={crumbClass('')} {...moveTarget('', rootLabel, !sharedRoot)}>
                {rootLabel}
              </Link>
              {folder?.path.map((p) => (
                <span key={p.id} className="flex items-center gap-1">
                  <ChevronRight className="size-4 text-muted-foreground" />
                  <Link to={'/f/' + p.id} draggable={moves ? false : undefined} className={crumbClass(p.id)} {...moveTarget(p.id, p.name, !sharedRoot)}>
                    {p.name}
                  </Link>
                </span>
              ))}
              <ChevronRight className="size-4 text-muted-foreground" />
              <h1 className="font-semibold tracking-tight">{folder?.folder.name ?? '…'}</h1>
            </nav>
            {folder && (
              <div className="flex items-center gap-2">
                {canWrite && (
                  <Button size="sm" variant="outline" onClick={createFolder}>
                    <FolderPlus className="size-4" /> New folder
                  </Button>
                )}
                {!local && (
                  <Button size="sm" variant="outline" onClick={() => setShare({ folderId: folder.folder.id, isOwner: isFolderOwner })}>
                    <Share2 className="size-4" /> Share
                  </Button>
                )}
                {(canWrite || isFolderOwner) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="ghost" aria-label="Folder actions">
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => renameFolder(folder.folder.id, folder.folder.name)}>
                        <Pencil className="size-4" /> Rename
                      </DropdownMenuItem>
                      {isFolderOwner && (
                        <>
                          <DropdownMenuItem onSelect={() => setMoveItems({ notes: [], folders: [folder.folder.id] })}>
                            <FolderInput className="size-4" /> Move
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={trashFolder} className="text-destructive">
                            <Trash2 className="size-4" /> Move to trash
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
          </div>
        )}

        {tags.length > 0 && !folderId && <TagFilter tags={tags} selected={tag} onSelect={(t) => update({ tag: t })} />}

        {notes === null ? (
          layout === 'grid' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] sm:gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-56 rounded-lg" />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          )
        ) : notes.length === 0 && folders.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed py-16 text-center">
            <FileText className="size-8 text-muted-foreground" />
            <p className="text-muted-foreground">{emptyText}</p>
            {canWrite && (
              <Button size="lg" onClick={() => navigate(folder ? '/new?folder=' + folder.folder.id : '/new')}>
                <Plus className="size-4" /> New document
              </Button>
            )}
          </div>
        ) : (
          <ItemView
            layout={layout}
            folders={folders}
            notes={notes}
            showLocation={flat || scope === 'all' || scope === 'shared' || recent}
            recent={recent}
            selected={selected}
            allSelected={allSelected}
            onSelectAll={() => setSelected(allSelected ? new Set() : new Set(allKeys))}
            onSelect={toggleSelected}
            onPin={togglePin}
            onTag={(t) => update({ tag: t })}
            onMenu={(target, x, y) => setMenu({ target, x, y })}
            dropTarget={drop.row?.id}
            moves={moves}
            itemDrag={itemDrag}
            dragged={dragged}
            folderDrop={(f) => moveTarget(f.id, f.name, listDrop)}
          />
        )}
        {notes && hasMore && (
          <div ref={sentinel} className="flex justify-center py-4" data-testid="load-more">
            <Button variant="ghost" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
        {notes && !hasMore && notes.length > pageSize && (
          <p className="py-4 text-center text-xs text-muted-foreground" data-testid="list-end">
            All {notes.length} documents loaded.
          </p>
        )}
      </main>
      </div>

      {selected.size > 0 && !moveItems && (
        <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4" data-testid="selection-bar">
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 shadow-lg">
            <span className="px-1 text-sm font-medium">{selected.size} selected</span>
            <Button size="sm" variant="outline" onClick={() => setMoveItems(selection)}>
              <FolderInput className="size-4" /> Move
            </Button>
            <Button size="sm" variant="outline" onClick={() => void trashItems(selection, '')}>
              <Trash2 className="size-4" /> Move to trash
            </Button>
            <Button size="icon" variant="ghost" aria-label="Clear selection" onClick={() => setSelected(new Set())}>
              <X className="size-4" />
            </Button>
          </div>
        </div>
      )}
      <MoveDialog
        open={!!moveItems}
        onOpenChange={(o) => !o && setMoveItems(null)}
        notes={moveItems?.notes ?? noItems}
        folders={moveItems?.folders ?? noItems}
        onMoved={refresh}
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
            refresh()
          }}
        />
      )}
      {menu && (
        // Right-click and the row's ⋯ button open the same menu, anchored at a point.
        <PointMenu x={menu.x} y={menu.y} entries={menuEntries(menu.target)} onClose={() => setMenu(null)} testId="item-menu" />
      )}
      <NameDialog state={nameDialog} onClose={() => setNameDialog(null)} />
      {moveDrop.dialog}
    </div>
  )
}

function SelectBox({ checked, anySelected, label, onChange }: { checked: boolean; anySelected: boolean; label: string; onChange: () => void }) {
  // The label fills the column and the row padding, so a near miss selects instead of opening.
  return (
    <label className="relative z-10 -my-2 -ml-3 -mr-1.5 flex cursor-pointer items-center self-stretch py-2 pl-3 pr-1.5">
      <Checkbox
        checked={checked}
        onCheckedChange={onChange}
        aria-label={label}
        className={cn(
          'bg-background transition-opacity',
          checked || anySelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
      />
    </label>
  )
}

// The row link covers the whole row with ::after. Controls inside the row sit above it with z-10.
const rowLink = 'flex min-w-0 items-center gap-2 after:absolute after:inset-0 after:content-[""] focus-visible:outline-none'
const cols = (loc: boolean) =>
  loc
    ? 'grid-cols-[1.5rem_minmax(0,1fr)_1.75rem] sm:grid-cols-[1.5rem_minmax(0,1fr)_10rem_10rem_8rem_1.75rem]'
    : 'grid-cols-[1.5rem_minmax(0,1fr)_1.75rem] sm:grid-cols-[1.5rem_minmax(0,1fr)_10rem_8rem_1.75rem]'

function Owner({ name, ownerId }: { name: string; ownerId?: string }) {
  if (!name) return <span className="hidden sm:block" />
  return (
    <span className="hidden min-w-0 items-center gap-1.5 text-muted-foreground sm:flex" title={'Owner: ' + name}>
      <PersonAvatar id={ownerId} name={name} size={20} />
      <span className="truncate">{name}</span>
    </span>
  )
}

interface ItemListProps {
  folders: FolderSummary[]
  notes: NoteSummary[]
  showLocation: boolean
  selected: Set<string>
  allSelected: boolean
  onSelectAll: () => void
  onSelect: (key: string) => void
  onPin: (n: NoteSummary) => void
  onTag: (tag: string) => void
  // recent shows when the viewer last opened each document instead of when it changed.
  recent?: boolean
  onMenu: (target: MenuTarget, x: number, y: number) => void
  // dropTarget is the folder row that files dragged over the page will land in.
  dropTarget?: string
  // Moves by drag: on with the document tree. Rows then drag the item, not the address of their link.
  moves: boolean
  // The drag source of an item, whether the item is in the running drag, and the drop place of a folder.
  itemDrag: (t: MenuTarget) => DragAttrs
  dragged: (t: MenuTarget) => boolean
  folderDrop: (f: FolderSummary) => DragAttrs
}

function MenuButton({ label, onOpen }: { label: string; onOpen: (x: number, y: number) => void }) {
  return (
    <button
      aria-label={'Actions for ' + label}
      className="relative z-10 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        onOpen(r.right - 208, r.bottom + 4)
      }}
    >
      <MoreHorizontal className="size-4" />
    </button>
  )
}

// LayoutToggle switches the list between rows and cards, as the list and grid buttons of Google Docs do.
function LayoutToggle({ layout, onChange, className }: { layout: Layout; onChange: (l: Layout) => void; className?: string }) {
  return (
    <ToggleGroup
      type="single"
      value={layout}
      onValueChange={(v) => v && onChange(v as Layout)}
      size="sm"
      variant="outline"
      className={className}
      aria-label="Layout"
      data-testid="layout-toggle"
    >
      <ToggleGroupItem value="list" aria-label="List view" title="List view">
        <List className="size-4" />
      </ToggleGroupItem>
      <ToggleGroupItem value="grid" aria-label="Grid view" title="Grid view">
        <LayoutGrid className="size-4" />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

// ItemView shows the items as rows or as cards.
function ItemView({ layout, ...props }: ItemListProps & { layout: Layout }) {
  return layout === 'grid' ? <ItemGrid {...props} /> : <ItemList {...props} />
}

// ItemGrid shows folders as tiles, then documents as cards with a picture of the top of the page, as Google Docs does.
// Selection, menus, pins and drops work as in the list.
function ItemGrid({ folders, notes, showLocation, selected, allSelected, onSelectAll, onSelect, onPin, recent, onMenu, dropTarget, moves, itemDrag, dragged, folderDrop }: ItemListProps) {
  const any = selected.size > 0
  return (
    <div className="flex flex-col gap-6" data-testid="item-grid">
      <label className="flex w-fit cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
        <Checkbox checked={allSelected} onCheckedChange={onSelectAll} className={cn('bg-background', !any && 'opacity-60')} />
        Select all
      </label>
      {folders.length > 0 && (
        <section aria-label="Folders">
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Folders</h2>
          <ul data-testid="folder-list" className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
            {folders.map((f) => {
              const key = folderKey(f.id)
              const sel = selected.has(key)
              const t: MenuTarget = { kind: 'folder', folder: f }
              const fd = folderDrop(f)
              return (
                <li
                  key={f.id}
                  {...itemDrag(t)}
                  {...fd}
                  className={cn(
                    'group relative flex h-12 items-center gap-2 rounded-lg border bg-card px-3 text-sm transition-colors hover:bg-muted/60',
                    sel && 'border-primary/60 bg-primary/5',
                    (dropTarget === f.id || fd['data-move-over']) && 'bg-primary/10 ring-2 ring-primary/60',
                    dragged(t) && 'opacity-50',
                  )}
                  data-drop-folder={f.id}
                  data-drop-name={f.name}
                  data-drop-target={dropTarget === f.id || undefined}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    onMenu({ kind: 'folder', folder: f }, e.clientX, e.clientY)
                  }}
                >
                  {/* The checkbox takes the place of the folder icon on hover and while items are selected. */}
                  <Checkbox
                    checked={sel}
                    onCheckedChange={() => onSelect(key)}
                    aria-label={'Select ' + f.name}
                    className={cn('absolute left-3 z-10 bg-background transition-opacity', sel || any ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch-show')}
                  />
                  <Link to={'/f/' + f.id} draggable={moves ? false : undefined} className={cn(rowLink, 'flex-1')} title={f.name}>
                    <Folder
                      className={cn('size-4 shrink-0 fill-muted-foreground/20 text-muted-foreground', sel || any ? 'opacity-0' : 'group-hover:opacity-0 touch-hide')}
                    />
                    <span className="truncate font-medium">{f.name}</span>
                  </Link>
                  <span className="shrink-0 text-xs text-muted-foreground" data-testid="folder-count">
                    {f.items === 0 ? 'empty' : f.items}
                  </span>
                  <MenuButton label={f.name} onOpen={(x, y) => onMenu({ kind: 'folder', folder: f }, x, y)} />
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {notes.length > 0 && (
        <section aria-label="Documents">
          {folders.length > 0 && <h2 className="mb-2 text-sm font-medium text-muted-foreground">Documents</h2>}
          {/* Two cards side by side on a phone, as Google Docs does. One card per row is too tall and its page too small. */}
          <ul data-testid="note-list" className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] sm:gap-4">
            {notes.map((n) => {
              const key = noteKey(n.alias)
              const sel = selected.has(key)
              const when = recent && n.visited_at ? 'Opened ' + relativeTime(n.visited_at) : relativeTime(n.updated_at)
              const t: MenuTarget = { kind: 'note', note: n }
              return (
                <li
                  key={n.id}
                  {...itemDrag(t)}
                  className={cn(
                    'group relative flex flex-col overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-md',
                    sel && 'border-primary/60 ring-2 ring-primary/40',
                    dragged(t) && 'opacity-50',
                  )}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    onMenu({ kind: 'note', note: n }, e.clientX, e.clientY)
                  }}
                >
                  <PageThumb text={n.preview ?? ''} />
                  <div className="absolute top-2 left-2 z-10">
                    <Checkbox
                      checked={sel}
                      onCheckedChange={() => onSelect(key)}
                      aria-label={'Select ' + noteTitle(n)}
                      className={cn(
                        'bg-background shadow-sm transition-opacity',
                        sel || any ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch-show',
                      )}
                    />
                  </div>
                  <button
                    className={cn(
                      'absolute top-2 right-2 z-10 rounded bg-background p-1 text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 hover:text-primary focus-visible:opacity-100 touch-show',
                      n.pinned && 'text-primary opacity-100',
                    )}
                    aria-label={n.pinned ? 'Unpin' : 'Pin'}
                    onClick={() => onPin(n)}
                  >
                    {n.pinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}
                  </button>
                  <div className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5" data-testid="note-name">
                    <Link to={'/n/' + n.alias} draggable={moves ? false : undefined} className={rowLink} title={noteTitle(n)}>
                      {n.slides ? <Presentation className="size-4 shrink-0 text-primary" /> : <FileText className="size-4 shrink-0 text-primary" />}
                      <span className="truncate text-sm font-medium">{noteTitle(n)}</span>
                    </Link>
                    <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {n.owner && <PersonAvatar id={n.owner_id} name={n.owner} size={16} />}
                      <span className="truncate" title={`${n.owner ? n.owner + ' · ' : ''}${n.view_count} views`}>
                        {when}
                        {showLocation && n.folder_name ? ' · ' + n.folder_name : ''}
                      </span>
                      <span className="ml-auto flex shrink-0 items-center">
                        <MenuButton label={noteTitle(n)} onOpen={(x, y) => onMenu({ kind: 'note', note: n }, x, y)} />
                      </span>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

// ItemList shows folders, then documents, as rows: name, location, owner and last change.
function ItemList({ folders, notes, showLocation, selected, allSelected, onSelectAll, onSelect, onPin, onTag, recent, onMenu, dropTarget, moves, itemDrag, dragged, folderDrop }: ItemListProps) {
  const navigate = useNavigate()
  const any = selected.size > 0
  const row = (sel: boolean) =>
    cn('group relative grid items-center gap-3 border-t px-3 py-2 text-sm transition-colors hover:bg-muted/60', cols(showLocation), sel && 'bg-primary/5')
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className={cn('grid items-center gap-3 px-3 py-2 text-xs font-medium text-muted-foreground', cols(showLocation))}>
        <Checkbox checked={allSelected} onCheckedChange={onSelectAll} aria-label="Select all" className={cn('bg-background', !any && 'opacity-60')} />
        <span>Name</span>
        {showLocation && <span className="hidden sm:block">Location</span>}
        <span className="hidden sm:block">Owner</span>
        <span className="hidden sm:block">{recent ? 'Last opened' : 'Last modified'}</span>
        <span />
      </div>
      {folders.length > 0 && (
        <ul data-testid="folder-list">
          {folders.map((f) => {
            const key = folderKey(f.id)
            const t: MenuTarget = { kind: 'folder', folder: f }
            const fd = folderDrop(f)
            return (
              <li
                key={f.id}
                {...itemDrag(t)}
                {...fd}
                className={cn(
                  row(selected.has(key)),
                  (dropTarget === f.id || fd['data-move-over']) && 'bg-primary/10 ring-2 ring-primary/60 ring-inset',
                  dragged(t) && 'opacity-50',
                )}
                data-drop-folder={f.id}
                data-drop-name={f.name}
                data-drop-target={dropTarget === f.id || undefined}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onMenu({ kind: 'folder', folder: f }, e.clientX, e.clientY)
                }}
              >
                <SelectBox checked={selected.has(key)} anySelected={any} label={'Select ' + f.name} onChange={() => onSelect(key)} />
                <Link to={'/f/' + f.id} draggable={moves ? false : undefined} className={rowLink}>
                  <Folder className="size-4 shrink-0 fill-muted-foreground/20 text-muted-foreground" />
                  {/* Baseline alignment: the smaller count sits on the same text line as the name. */}
                  <span className="flex min-w-0 items-baseline gap-3">
                    <span className="truncate font-medium">{f.name}</span>
                    <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline" data-testid="folder-count">
                      {f.items === 0 ? 'empty' : f.items === 1 ? '1 item' : f.items + ' items'}
                    </span>
                  </span>
                </Link>
                {showLocation && <span className="hidden sm:block" />}
                <Owner name={f.owner} ownerId={f.owner_id} />
                <span className="hidden text-muted-foreground sm:block">{relativeTime(f.updated_at)}</span>
                <span className="flex items-center justify-end">
                  <MenuButton label={f.name} onOpen={(x, y) => onMenu({ kind: 'folder', folder: f }, x, y)} />
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {notes.length > 0 && (
        <ul data-testid="note-list">
          {notes.map((n) => {
            const key = noteKey(n.alias)
            const t: MenuTarget = { kind: 'note', note: n }
            return (
              <li
                key={n.id}
                {...itemDrag(t)}
                className={cn(row(selected.has(key)), dragged(t) && 'opacity-50')}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onMenu({ kind: 'note', note: n }, e.clientX, e.clientY)
                }}
              >
                <SelectBox checked={selected.has(key)} anySelected={any} label={'Select ' + noteTitle(n)} onChange={() => onSelect(key)} />
                <div className="flex min-w-0 flex-col" data-testid="note-name">
                  <div className="flex min-w-0 items-center gap-2">
                    <Link to={'/n/' + n.alias} draggable={moves ? false : undefined} className={rowLink}>
                      {n.slides ? <Presentation className="size-4 shrink-0 text-muted-foreground" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
                      <span className="truncate">{noteTitle(n)}</span>
                    </Link>
                    {n.tags.length > 0 && <RowTags tags={n.tags} onTag={onTag} />}
                    <button
                      className={cn(
                        'relative z-10 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-primary focus-visible:opacity-100',
                        n.pinned && 'text-primary opacity-100',
                      )}
                      aria-label={n.pinned ? 'Unpin' : 'Pin'}
                      onClick={() => onPin(n)}
                    >
                      {n.pinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}
                    </button>
                    {n.slides && (
                      <a href={'/p/' + n.alias} target="_blank" rel="noreferrer" className="relative z-10 shrink-0 text-muted-foreground hover:text-primary" aria-label="Present" title="Present the slides">
                        <Presentation className="size-3.5" />
                      </a>
                    )}
                  </div>
                  {n.snippet && <p className="truncate pl-6 text-xs text-muted-foreground">{n.snippet}</p>}
                </div>
                {showLocation && (
                  <span className="hidden min-w-0 sm:block">
                    {n.folder_name ? (
                      <button
                        onClick={() => navigate('/f/' + n.folder_id)}
                        className="relative z-10 flex max-w-full items-center gap-1 text-muted-foreground hover:text-primary"
                        title={'In ' + n.folder_name}
                      >
                        <Folder className="size-3.5 shrink-0" />
                        <span className="truncate">{n.folder_name}</span>
                      </button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </span>
                )}
                <Owner name={n.owner} ownerId={n.owner_id} />
                <span className="hidden text-muted-foreground sm:block" title={`${n.view_count} views`}>
                  {relativeTime(recent && n.visited_at ? n.visited_at : n.updated_at)}
                </span>
                <span className="flex items-center justify-end">
                  <MenuButton label={noteTitle(n)} onOpen={(x, y) => onMenu({ kind: 'note', note: n }, x, y)} />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// TagFilter shows one row of the most used tags. "All tags" opens a searchable list. The selected tag stays in view.
function TagFilter({ tags, selected, onSelect }: { tags: TagCount[]; selected: string; onSelect: (tag: string) => void }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const ordered = useMemo(() => {
    const sel = tags.find((t) => t.tag === selected)
    return sel ? [sel, ...tags.filter((t) => t !== sel)] : tags
  }, [tags, selected])
  const matches = tags.filter((t) => t.tag.toLowerCase().includes(filter.trim().toLowerCase()))
  const pick = (tag: string) => {
    onSelect(selected === tag ? '' : tag)
    setOpen(false)
  }

  return (
    <div className="mb-4 flex h-9 items-center gap-2">
      <Tag className="size-3.5 shrink-0 text-muted-foreground" />
      {/* One row only: tags that do not fit wrap to a hidden second row. */}
      <div className="flex h-6 min-w-0 flex-1 flex-wrap gap-1.5 overflow-hidden" data-testid="tag-filter">
        {ordered.map((t) => (
          <TagChip key={t.tag} tag={t} selected={selected === t.tag} onClick={() => pick(t.tag)} />
        ))}
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground">
            All {tags.length} tags <ChevronDown className="size-3" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-2" data-testid="tag-list">
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter tags" className="mb-2 h-8" autoFocus />
          <div className="max-h-72 overflow-y-auto">
            {matches.map((t) => (
              <button
                key={t.tag}
                onClick={() => pick(t.tag)}
                aria-label={`${t.tag}, ${t.count} ${t.count === 1 ? 'document' : 'documents'}`}
                className={cn(
                  'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted',
                  selected === t.tag && 'font-medium text-primary',
                )}
              >
                <span className="text-muted-foreground">#</span>
                <span className="min-w-0 flex-1 truncate">{t.tag}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{t.count}</span>
              </button>
            ))}
            {matches.length === 0 && <p className="px-2 py-3 text-center text-sm text-muted-foreground">No tag matches.</p>}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

// RowTags fills the space the title leaves. Tags that do not fit are hidden and counted in a "+N" chip.
function RowTags({ tags, onTag }: { tags: string[]; onTag: (tag: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(tags.length)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const b = el.getBoundingClientRect()
      const chips = Array.from(el.children)
      const i = chips.findIndex((c) => {
        const r = c.getBoundingClientRect()
        return r.top >= b.bottom || r.right > b.right + 0.5
      })
      setShown(i < 0 ? chips.length : i)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [tags])
  const hidden = tags.length - shown
  return (
    <div className="hidden min-w-0 flex-[1_1_0] items-center gap-1.5 md:flex">
      {/* One row only: tags that do not fit wrap to a hidden second row. */}
      <div ref={box} className="flex h-4 min-w-0 flex-wrap gap-1.5 overflow-hidden" data-testid="row-tags">
        {tags.map((t, i) => (
          <button
            key={t}
            onClick={() => onTag(t)}
            tabIndex={i < shown ? undefined : -1}
            className={cn('relative z-10 shrink-0 rounded-md bg-muted/70 px-1.5 text-xs text-foreground/80 hover:text-primary', i >= shown && 'invisible')}
          >
            <span className="text-muted-foreground">#</span>
            {t}
          </button>
        ))}
      </div>
      {hidden > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              className="relative z-10 shrink-0 rounded-md bg-muted/70 px-1.5 text-xs text-muted-foreground hover:text-primary"
              aria-label={`${hidden} more ${hidden === 1 ? 'tag' : 'tags'}`}
              data-testid="row-tags-more"
            >
              +{hidden}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-56 p-1" data-testid="row-tag-list">
            <div className="max-h-72 overflow-y-auto">
              {tags.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setOpen(false)
                    onTag(t)
                  }}
                  className="flex w-full items-center gap-1 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                >
                  <span className="text-muted-foreground">#</span>
                  <span className="min-w-0 flex-1 truncate">{t}</span>
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

function TagChip({ tag, selected, onClick }: { tag: TagCount; selected: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      aria-label={`${tag.tag}, ${tag.count} ${tag.count === 1 ? 'document' : 'documents'}`}
      className={cn(
        'inline-flex h-6 items-center rounded-md border px-2 text-xs transition-colors',
        selected
          ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
          : 'border-border/70 bg-card text-foreground/80 hover:border-primary/60 hover:text-foreground',
      )}
    >
      <span className={selected ? 'opacity-70' : 'text-muted-foreground'}>#</span>
      {tag.tag}
      <span className={cn('ml-1.5 tabular-nums', selected ? 'opacity-70' : 'text-muted-foreground')}>{tag.count}</span>
    </button>
  )
}

const readOnlyFolder = 'You cannot add documents to this folder.'

interface DropTarget {
  id: string
  name: string
}

// rowAt finds the folder row under a drag event, from the data-drop-* attributes of ItemList.
function rowAt(e: React.DragEvent): DropTarget | null {
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-drop-folder]') : null
  return el ? { id: el.dataset.dropFolder!, name: el.dataset.dropName ?? '' } : null
}

// useDropImport turns files dropped on the page into notes, in the folder row under the drop, else in the page folder.
// Only drags that carry files count. A disabled page still takes the drop, so that the browser does not open the file.
function useDropImport(opts: {
  enabled: boolean
  folder?: DropTarget
  canWrite: boolean
  rootLabel: string
  onDone: () => void
  open: (alias: string) => void
}) {
  const { enabled, folder, canWrite, rootLabel, onDone, open } = opts
  const [over, setOver] = useState(false)
  const [row, setRow] = useState<DropTarget | null>(null)
  const depth = useRef(0)
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const reset = () => {
    depth.current = 0
    setOver(false)
    setRow(null)
  }
  useEffect(reset, [enabled, folder?.id])
  const run = async (files: File[], target?: DropTarget) => {
    const ok = files.filter((f) => isImportable(f.name))
    if (ok.length === 0) {
      toast.error('Drop a greydoc .zip or a Markdown file.')
      return
    }
    const t = toast.loading(ok.length === 1 ? `Importing ${ok[0].name}…` : `Importing ${ok.length} files…`)
    const results = await importFiles(ok, target?.id)
    toast.dismiss(t)
    for (const r of results) {
      if (r.error || !r.note) {
        toast.error(`${r.file}: ${r.error}`)
        continue
      }
      const n = r.note
      const action = { label: 'Open', onClick: () => open(n.alias) }
      if (n.renamed) toast.warning(`Imported “${n.title || r.file}” at /${n.alias}. Its old address is taken here.`, { action })
      else toast.success(`Imported “${n.title || r.file}”`, { action })
    }
    onDone()
  }
  const label = row ? 'Drop into ' + row.name : !canWrite ? readOnlyFolder : 'Drop into ' + (folder?.name ?? rootLabel)
  return {
    over: enabled && over,
    row: enabled ? row : null,
    label,
    handlers: {
      onDragEnter: (e: React.DragEvent) => {
        if (!enabled || !hasFiles(e)) return
        depth.current++
        setOver(true)
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!enabled || !hasFiles(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) reset()
      },
      onDragOver: (e: React.DragEvent) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        if (!enabled) {
          e.dataTransfer.dropEffect = 'none'
          return
        }
        e.dataTransfer.dropEffect = 'copy'
        const r = rowAt(e)
        if (r?.id !== row?.id) setRow(r)
      },
      onDrop: (e: React.DragEvent) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        if (!enabled) return
        const r = rowAt(e)
        reset()
        if (!r && !canWrite) {
          toast.error(readOnlyFolder)
          return
        }
        void run(Array.from(e.dataTransfer.files), r ?? folder)
      },
    },
  }
}
