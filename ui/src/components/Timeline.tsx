import { useCallback, useEffect, useState } from 'react'
import { Bot, Camera, ChevronDown, Cog, ChevronRight, History, Pencil, RotateCcw, Sparkles, Timer, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { StructureDiffView } from '@/components/StructureDiff'
import { api, ApiError, withShare } from '@/lib/api'
import { sourceLabel, type Source } from '@/lib/authors'
import { PersonAvatar } from '@/components/PersonAvatar'
import { relativeTime, shortDateTime } from '@/lib/time'
import { describe, type AuditEvent as Event } from '@/lib/events'
import { cn } from '@/lib/utils'
import { deleteSnapshot, renameSnapshot, restoreSnapshot, snapshotDiff, snapshotTitle, type Snapshot, type SnapshotDiff } from '@/lib/snapshots'

interface Author {
  user_id: string
  name: string
  source: Source
}

interface Revision {
  id: number
  authors: Author[]
  sources: Source[]
  added: number
  removed: number
  started_at: string
  ended_at: string
  patch?: string
  text?: string
}

interface Entry {
  kind: 'revision' | 'snapshot' | 'event'
  at: string
  revision?: Revision
  snapshot?: Snapshot
  event?: Event
}

interface TimelineData {
  entries: Entry[]
  pending: { authors: Author[]; since: string } | null
}

export function SourceBadge({ source }: { source: Source }) {
  if (source === 'human') return null
  const Icon = source === 'agent' ? Bot : source === 'ai_assisted' ? Sparkles : source === 'system' ? Cog : RotateCcw
  return (
    <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px] font-medium">
      <Icon className="size-3" /> {sourceLabel[source]}
    </Badge>
  )
}

function DiffView({ patch }: { patch: string }) {
  return (
    <pre className="mt-2 max-h-80 overflow-auto rounded-md border bg-card p-2 font-mono text-[11px] leading-relaxed">
      {patch.split('\n').map((line, i) => (
        <div
          key={i}
          className={cn(
            'whitespace-pre-wrap',
            line.startsWith('+') && 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
            line.startsWith('-') && 'bg-red-500/10 text-red-700 dark:text-red-300',
            line.startsWith('@@') && 'text-muted-foreground',
          )}
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

interface SuggestionDetail {
  id: string
  original: string
  proposed: string
  reason: string
  status: 'pending' | 'accepted' | 'rejected'
  author_name: string
  source: Source
  decided_by?: string
  stale: boolean
  detached: boolean
  ai_prompt?: AIPrompt
}

interface AIPrompt {
  action: string
  label?: string
  instruction?: string
  model?: string
  messages: { role: string; content: string }[]
}

// aiActions name the actions of AI requests recorded before presets had labels.
const aiActions: Record<string, string> = {
  refine: 'Refine',
  shorten: 'Shorten',
  fix: 'Fix spelling and grammar',
  diagram: 'Make a diagram',
  continue: 'Continue writing',
  prompt: 'Custom request',
  revise: 'Revise the suggestion',
}

// PromptDetails shows what was asked of the AI: the action and the person's words, and the full prompt on demand.
function PromptDetails({ prompt }: { prompt: AIPrompt }) {
  const [full, setFull] = useState(false)
  return (
    <div className="rounded border border-purple-500/30 bg-purple-500/5 px-2 py-1.5 text-xs" data-testid="ai-prompt">
      <div className="flex items-center gap-2">
        <span className="font-medium">AI request: {prompt.label || aiActions[prompt.action] || prompt.action}</span>
        {prompt.model && <span className="font-mono text-[10px] text-muted-foreground">{prompt.model}</span>}
      </div>
      {prompt.instruction && <p className="mt-1">“{prompt.instruction}”</p>}
      <button className="mt-1 text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setFull(!full)}>
        {full ? 'Hide the full prompt' : 'Show the full prompt'}
      </button>
      {full && (
        <div className="mt-1.5 flex flex-col gap-1.5" data-testid="ai-prompt-full">
          {prompt.messages.map((m, i) => (
            <div key={i}>
              <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{m.role}</div>
              <pre className="max-h-60 overflow-auto rounded bg-background px-2 py-1 font-mono text-[11px] whitespace-pre-wrap">{m.content}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface ThreadDetail {
  id: string
  quote: string
  status: string
  detached: boolean
  comments: { id: string; author_name: string; source: Source; body: string; created_at: string }[]
}

function SuggestionDetails({ alias, id, canDecide, onShow, onChanged }: { alias: string; id: string; canDecide: boolean; onShow: (id: string) => void; onChanged: () => void }) {
  const [sg, setSg] = useState<SuggestionDetail | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api.get<SuggestionDetail>(withShare(`/api/notes/${alias}/suggestions/${id}`)).then(setSg).catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [alias, id])
  useEffect(load, [load])
  if (error) return <p className="mt-2 text-xs text-muted-foreground">This suggestion is no longer available.</p>
  if (!sg) return null
  const decide = async (accept: boolean) => {
    const base = `/api/notes/${alias}/suggestions/${id}/`
    try {
      if (accept) {
        try {
          await api.post(base + 'accept')
        } catch (e) {
          if (e instanceof ApiError && e.code === 'stale' && confirm('The text changed since this suggestion. Apply it anyway?')) await api.post(base + 'accept', { force: true })
          else throw e
        }
      } else await api.post(base + 'reject')
      load()
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }
  const statusText = sg.status === 'pending' ? (sg.stale ? 'Pending, the text changed since' : 'Pending') : `${sg.status === 'accepted' ? 'Accepted' : 'Rejected'}${sg.decided_by ? ' by ' + sg.decided_by : ''}`
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-testid="timeline-suggestion">
      <div className="text-xs text-muted-foreground">{statusText}</div>
      {sg.original && <div className="max-h-40 overflow-auto rounded bg-red-500/10 px-2 py-1 font-mono text-xs whitespace-pre-wrap line-through decoration-red-500/60">{sg.original}</div>}
      {sg.proposed && <div className="max-h-60 overflow-auto rounded bg-emerald-500/10 px-2 py-1 font-mono text-xs whitespace-pre-wrap">{sg.proposed}</div>}
      {sg.reason && !sg.ai_prompt && <p className="text-xs">{sg.reason}</p>}
      {sg.ai_prompt && <PromptDetails prompt={sg.ai_prompt} />}
      <div className="flex flex-wrap gap-1.5 pt-1">
        {sg.status === 'pending' && !sg.detached && (
          <Button size="sm" variant="ghost" className="h-7" onClick={() => onShow(id)}>
            Show in editor
          </Button>
        )}
        {sg.status === 'pending' && canDecide && (
          <>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => decide(false)}>
              Reject
            </Button>
            <Button size="sm" variant="outline" className="h-7" onClick={() => decide(true)}>
              Accept
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function ThreadDetails({ alias, id, onShow }: { alias: string; id: string; onShow: (id: string) => void }) {
  const [th, setTh] = useState<ThreadDetail | null | undefined>(undefined)
  useEffect(() => {
    api.get<{ threads: ThreadDetail[] }>(withShare(`/api/notes/${alias}/comments`)).then((r) => setTh(r.threads.find((t) => t.id === id) ?? null))
  }, [alias, id])
  if (th === undefined) return null
  if (th === null) return <p className="mt-2 text-xs text-muted-foreground">This thread was deleted.</p>
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-testid="timeline-thread">
      <blockquote className={cn('border-l-2 border-yellow-500/70 pl-2 text-xs text-muted-foreground', th.detached && 'line-through')}>{th.quote}</blockquote>
      {th.comments.map((c) => (
        <div key={c.id} className="text-xs">
          <span className="font-medium">{c.author_name}</span> <span className="text-muted-foreground">{relativeTime(c.created_at)}</span>
          <p className="whitespace-pre-wrap">{c.body}</p>
        </div>
      ))}
      <div className="flex gap-1.5 pt-1">
        <span className="text-xs text-muted-foreground">{th.status === 'resolved' ? 'Resolved' : 'Open'}</span>
        {!th.detached && (
          <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => onShow(id)}>
            Show in editor
          </Button>
        )}
      </div>
    </div>
  )
}

function EventRow({ alias, ev, at, canDecide, onShow, onChanged }: { alias: string; ev: Event; at: string; canDecide: boolean; onShow: (id: string) => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const suggestionId = ev.kind.startsWith('suggestion.') ? String(ev.data?.suggestion ?? '') : ''
  const threadId = ev.kind.startsWith('comment.') && ev.kind !== 'comment.delete' ? String(ev.data?.thread ?? '') : ''
  const expandable = !!(suggestionId || threadId)
  const head = (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{ev.actor_name}</span>
        <span className="text-muted-foreground">{describe(ev)}</span>
        <SourceBadge source={ev.source} />
      </div>
      <div className="text-xs text-muted-foreground" title={shortDateTime(at)}>
        {relativeTime(at)}
        {ev.client ? ` · via ${ev.client}` : ''}
      </div>
    </div>
  )
  return (
    <li className="flex gap-3 pb-5 text-sm" data-testid="timeline-event">
      <PersonAvatar name={ev.actor_name} id={ev.actor_id} />
      <div className="min-w-0 flex-1">
        {expandable ? (
          <button className="flex w-full items-start gap-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" /> : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
            {head}
          </button>
        ) : (
          head
        )}
        {open && suggestionId && <SuggestionDetails alias={alias} id={suggestionId} canDecide={canDecide} onShow={onShow} onChanged={onChanged} />}
        {open && threadId && <ThreadDetails alias={alias} id={threadId} onShow={onShow} />}
      </div>
    </li>
  )
}

function RevisionRow({ alias, rev, canRestore, onRestored }: { alias: string; rev: Revision; canRestore: boolean; onRestored: () => void }) {
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState<Revision | null>(null)
  const toggle = async () => {
    if (!full) setFull(await api.get<Revision>(withShare(`/api/notes/${alias}/revisions/${rev.id}`)))
    setOpen(!open)
  }
  const restore = async () => {
    if (!confirm('Replace the current text with this version? The change is recorded in the timeline.')) return
    await api.post(`/api/notes/${alias}/revisions/${rev.id}/restore`)
    toast.success('Version restored')
    onRestored()
  }
  const names = [...new Set(rev.authors.map((a) => a.name || 'someone'))]
  return (
    <li className="relative flex gap-3 pb-5" data-testid="timeline-revision">
      <div className="flex -space-x-2">
        {rev.authors.slice(0, 3).map((a) => (
          <PersonAvatar key={a.user_id + a.source} name={a.name} id={a.user_id} />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <button className="flex w-full items-start gap-1 text-left" onClick={toggle}>
          {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" /> : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="font-medium">{names.join(', ')}</span>
              <span className="text-muted-foreground">edited</span>
              {rev.sources.map((s) => (
                <SourceBadge key={s} source={s} />
              ))}
            </div>
            <div className="flex gap-2 text-xs text-muted-foreground">
              <span title={shortDateTime(rev.ended_at)}>{relativeTime(rev.ended_at)}</span>
              <span className="text-emerald-600">+{rev.added}</span>
              <span className="text-red-600">−{rev.removed}</span>
            </div>
          </div>
        </button>
        {open && full?.patch && (
          <>
            <DiffView patch={full.patch} />
            {canRestore && (
              <Button size="sm" variant="outline" className="mt-2" onClick={restore}>
                <RotateCcw className="size-3.5" /> Restore this version
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  )
}

// compareLabel names another snapshot in the "Compare with" list.
function compareLabel(o: Snapshot) {
  return (o.kind === 'interval' ? 'Automatic: ' : '') + snapshotTitle(o)
}

function SnapshotRow({
  alias,
  snap,
  others,
  canRestore,
  onChanged,
}: {
  alias: string
  snap: Snapshot
  others: Snapshot[]
  canRestore: boolean
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [against, setAgainst] = useState('current')
  const [view, setView] = useState<'text' | 'structure'>('text')
  const [diff, setDiff] = useState<SnapshotDiff | null>(null)
  const [label, setLabel] = useState('')
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
  const load = async (target: string) => {
    if (target === 'current') {
      setDiff(await snapshotDiff(alias, snap.id))
      setLabel('Changes since this snapshot')
      return
    }
    const other = others.find((o) => o.id === target)
    if (!other) return
    // The diff always goes from the older snapshot to the newer one.
    const [older, newer] = other.created_at < snap.created_at ? [other, snap] : [snap, other]
    setDiff(await snapshotDiff(alias, older.id, 'snapshot:' + newer.id))
    setLabel(`Changes from “${snapshotTitle(older)}” to “${snapshotTitle(newer)}”`)
  }
  const toggle = async () => {
    if (!open) {
      try {
        await load(against)
      } catch (e) {
        fail(e)
        return
      }
    }
    setOpen(!open)
  }
  const compareWith = async (target: string) => {
    setAgainst(target)
    try {
      await load(target)
    } catch (e) {
      fail(e)
    }
  }
  const restore = async () => {
    if (!confirm('Replace the current text with this snapshot? The change is recorded in the timeline.')) return
    try {
      await restoreSnapshot(alias, snap.id)
      toast.success('Snapshot restored')
      setOpen(false)
      onChanged()
    } catch (e) {
      fail(e)
    }
  }
  const rename = async () => {
    const name = prompt('Snapshot name', snap.name)
    if (name === null) return
    try {
      await renameSnapshot(alias, snap.id, name)
      onChanged()
    } catch (e) {
      fail(e)
    }
  }
  const remove = async () => {
    if (!confirm(`Delete the snapshot “${snapshotTitle(snap)}”? This cannot be undone.`)) return
    try {
      await deleteSnapshot(alias, snap.id)
      onChanged()
    } catch (e) {
      fail(e)
    }
  }
  const auto = snap.kind === 'interval'
  const sameAsCurrent = against === 'current' && diff !== null && !diff.patch
  return (
    <li className="relative flex gap-3 pb-5" data-testid="timeline-snapshot">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300">
        {auto ? <Timer className="size-4" /> : <Camera className="size-4" />}
      </div>
      <div className="min-w-0 flex-1">
        <button className="flex w-full items-start gap-1 text-left" onClick={toggle} aria-expanded={open}>
          {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" /> : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="font-medium">{snapshotTitle(snap)}</span>
              <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
                {auto ? 'Automatic snapshot' : 'Snapshot'}
              </Badge>
            </div>
            <div className="text-xs text-muted-foreground">
              <span title={shortDateTime(snap.created_at)}>{relativeTime(snap.created_at)}</span>
              {!auto && snap.created_by_name ? ` · ${snap.created_by_name}` : ''}
            </div>
          </div>
        </button>
        {open && diff && (
          <div data-testid="snapshot-diff">
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Select value={against} onValueChange={compareWith}>
                <SelectTrigger size="sm" className="h-7 max-w-full min-w-0 flex-1 text-xs" aria-label="Compare with">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="current">Compare with the current text</SelectItem>
                  {others.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      Compare with {compareLabel(o)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Tabs value={view} onValueChange={(v) => setView(v as 'text' | 'structure')}>
                <TabsList className="h-7">
                  <TabsTrigger value="text" className="px-2 text-xs">
                    Text
                  </TabsTrigger>
                  <TabsTrigger value="structure" className="px-2 text-xs">
                    Structure
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            {sameAsCurrent ? (
              <p className="mt-2 text-xs text-muted-foreground">The current text is the same as this snapshot.</p>
            ) : !diff.patch ? (
              <p className="mt-2 text-xs text-muted-foreground">The two snapshots have the same text.</p>
            ) : view === 'text' ? (
              <>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span>{label}:</span>
                  <span className="text-emerald-600">+{diff.added}</span>
                  <span className="text-red-600">−{diff.removed}</span>
                </div>
                <DiffView patch={diff.patch} />
              </>
            ) : (
              <StructureDiffView older={diff.base} newer={diff.other} />
            )}
            {canRestore && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {!sameAsCurrent && (
                  <Button size="sm" variant="outline" className="h-7" onClick={restore}>
                    <RotateCcw className="size-3.5" /> Restore this snapshot
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-7" onClick={rename}>
                  <Pencil className="size-3.5" /> Rename
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={remove}>
                  <Trash2 className="size-3.5" /> Delete
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

export function Timeline({
  alias,
  open,
  onOpenChange,
  canRestore,
  refreshKey,
  snapshots,
  onShow,
  onChanged,
}: {
  alias: string
  open: boolean
  onOpenChange: (o: boolean) => void
  canRestore: boolean
  refreshKey: number
  // snapshots shows snapshot entries and events. It follows the "snapshots" preference.
  snapshots: boolean
  onShow: (id: string) => void
  onChanged: () => void
}) {
  const [data, setData] = useState<TimelineData | null>(null)
  const load = useCallback(() => {
    api.get<TimelineData>(withShare(`/api/notes/${alias}/timeline`)).then(setData).catch(() => {})
  }, [alias])
  useEffect(() => {
    if (!open) return
    load()
    const t = setInterval(load, 20_000)
    return () => clearInterval(t)
  }, [open, load, refreshKey])
  const allSnapshots = (data?.entries ?? []).flatMap((e) => (e.snapshot ? [e.snapshot] : []))
  const entries = (data?.entries ?? []).filter((e) => snapshots || (e.kind !== 'snapshot' && !e.event?.kind.startsWith('snapshot.')))

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <History className="size-4" /> Timeline
          </SheetTitle>
          <SheetDescription>Every edit session, comment and permission change.</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {data?.pending && (
            <div className="mb-4 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              Editing now: {data.pending.authors.map((a) => a.name).join(', ')} since {relativeTime(data.pending.since)}
            </div>
          )}
          <ol className="flex flex-col" data-testid="timeline">
            {entries.map((e) =>
              e.snapshot ? (
                <SnapshotRow
                  key={'s' + e.snapshot.id}
                  alias={alias}
                  snap={e.snapshot}
                  others={allSnapshots.filter((o) => o.id !== e.snapshot!.id)}
                  canRestore={canRestore}
                  onChanged={load}
                />
              ) : e.revision ? (
                <RevisionRow key={'r' + e.revision.id} alias={alias} rev={e.revision} canRestore={canRestore} onRestored={load} />
              ) : e.event ? (
                <EventRow
                  key={'e' + e.event.id}
                  alias={alias}
                  ev={e.event}
                  at={e.at}
                  canDecide={canRestore}
                  onShow={(id) => {
                    onOpenChange(false)
                    onShow(id)
                  }}
                  onChanged={() => {
                    load()
                    onChanged()
                  }}
                />
              ) : null,
            )}
          </ol>
          {data && entries.length === 0 && <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>}
        </div>
      </SheetContent>
    </Sheet>
  )
}
