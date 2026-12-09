import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Camera, ChevronDown, ChevronUp, Columns2, History, RotateCcw, Timer, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SideBySideDiff } from '@/components/SideBySideDiff'
import { StructureDiffView } from '@/components/StructureDiff'
import { Preview } from '@/render/Preview'
import { api, withShare } from '@/lib/api'
import { sourceLabel } from '@/lib/authors'
import { shortDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { listSnapshots, restoreSnapshot, type Snapshot } from '@/lib/snapshots'
import { dayLabel, dayStarts, keepSelection, momentTitle, moments, type Moment, type RevisionInfo } from '@/lib/moments'

// VISIBLE is how many cards the stack shows behind the selected one.
const VISIBLE = 6
// STEP and SHRINK place each card behind the selected one: higher by STEP pixels and smaller by SHRINK.
const STEP = 22
const SHRINK = 0.04
// SESSIONS_KEY remembers in this browser whether the Time Machine shows edit sessions.
const SESSIONS_KEY = 'greydoc.timemachine.sessions'

function readSessions(): boolean {
  try {
    return localStorage.getItem(SESSIONS_KEY) === 'on'
  } catch {
    return false
  }
}

function writeSessions(on: boolean) {
  try {
    localStorage.setItem(SESSIONS_KEY, on ? 'on' : 'off')
  } catch {
    // The choice is a convenience. Without storage it lasts until the page closes.
  }
}

// tickLabel is the short time of a moment on the time bar: the time for today, the date otherwise.
function tickLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
}

// cardStyle places a card by its distance from the selected one. Newer cards fly out to the front.
export function cardStyle(distance: number): React.CSSProperties {
  if (distance < 0) return { transform: `translateY(${STEP * 2}px) scale(1.06)`, opacity: 0, pointerEvents: 'none', zIndex: 100 }
  return {
    transform: `translateY(${-distance * STEP}px) scale(${1 - distance * SHRINK})`,
    opacity: distance === 0 ? 1 : Math.max(0.3, 0.9 - distance * 0.1),
    zIndex: 99 - distance,
  }
}

function momentSub(m: Moment): string {
  if (m.kind === 'snapshot') return `${m.snapshot.kind === 'interval' ? 'Automatic · ' : ''}${shortDateTime(m.at)}`
  const r = m.revision
  const sources = r.sources.filter((s) => s !== 'human').map((s) => sourceLabel[s])
  return ['Edit session', ...sources, `+${r.added} −${r.removed}`, shortDateTime(m.at)].join(' · ')
}

function textURL(alias: string, m: Moment): string {
  return withShare(m.kind === 'snapshot' ? `/api/notes/${alias}/snapshots/${m.snapshot.id}` : `/api/notes/${alias}/revisions/${m.revision.id}`)
}

interface TimeMachineProps {
  alias: string
  open: boolean
  onOpenChange: (o: boolean) => void
  // currentText is the live text, shown as "Now" at the front of the stack.
  currentText: string
  canRestore: boolean
}

// TimeMachine shows the document and its snapshots as a stack of pages going back in time, with a time bar
// to jump to one. "Show edit sessions" adds the edit sessions of the timeline between the snapshots.
// The selected card can be compared with now or restored.
export function TimeMachine({ alias, open, onOpenChange, currentText, canRestore }: TimeMachineProps) {
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null)
  const [revs, setRevs] = useState<RevisionInfo[] | null>(null)
  const [sessions, setSessions] = useState(readSessions)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const requested = useRef(new Set<string>())
  const [index, setIndex] = useState(0)
  const [diffOpen, setDiffOpen] = useState(false)
  const [diffView, setDiffView] = useState<'structure' | 'text'>('structure')
  // keep is the card to select again once the list changes after "Show edit sessions" changed.
  const keep = useRef<{ key: string; at: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setIndex(0)
    setDiffOpen(false)
    setSnaps(null)
    listSnapshots(alias)
      .then((r) => setSnaps(r.snapshots))
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  }, [open, alias])

  useEffect(() => {
    if (!open || !sessions) return
    setRevs(null)
    api
      .get<{ entries: { kind: string; revision?: RevisionInfo }[] }>(withShare(`/api/notes/${alias}/timeline`))
      .then((d) => setRevs(d.entries.flatMap((e) => (e.kind === 'revision' && e.revision ? [e.revision] : []))))
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  }, [open, alias, sessions])

  const loading = snaps === null || (sessions && revs === null)
  const list = useMemo(() => (snaps === null ? [] : moments(snaps, sessions ? (revs ?? []) : [])), [snaps, revs, sessions])
  const count = list.length + 1
  const selected = index > 0 ? list[index - 1] : undefined

  useEffect(() => {
    if (!keep.current || loading) return
    setIndex(keepSelection(list, keep.current.key, keep.current.at))
    keep.current = null
  }, [list, loading])

  const toggleSessions = (on: boolean) => {
    keep.current = selected ? { key: selected.key, at: selected.at } : null
    setSessions(on)
    writeSessions(on)
  }

  // Load the text of the selected card and the next older one, so stepping back is quick.
  useEffect(() => {
    if (!open) return
    for (const m of [list[index - 1], list[index]]) {
      if (!m || requested.current.has(m.key)) continue
      requested.current.add(m.key)
      api
        .get<{ text?: string }>(textURL(alias, m))
        .then((full) => setTexts((t) => ({ ...t, [m.key]: full.text ?? '' })))
        .catch(() => requested.current.delete(m.key))
    }
  }, [open, list, index, alias])

  const go = useCallback((i: number) => setIndex(Math.max(0, Math.min(count - 1, i))), [count])

  const restore = async () => {
    if (!selected) return
    const what = selected.kind === 'snapshot' ? `the snapshot “${momentTitle(selected)}”` : `the version from ${shortDateTime(selected.at)}`
    if (!confirm(`Replace the current text with ${what}? The change is recorded in the timeline.`)) return
    try {
      if (selected.kind === 'snapshot') await restoreSnapshot(alias, selected.snapshot.id)
      else await api.post(`/api/notes/${alias}/revisions/${selected.revision.id}/restore`)
      toast.success(selected.kind === 'snapshot' ? 'Snapshot restored' : 'Version restored')
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  // The time bar lists the oldest card first and now last, as the stack goes back in time upwards.
  // With edit sessions, it labels the first card of each day, and snapshots stand out from sessions.
  const bar = useMemo(() => {
    const oldestFirst = [...list].reverse()
    const starts = dayStarts(oldestFirst)
    let dayNo = -1
    const items = oldestFirst.map((m, i) => {
      if (starts[i]) dayNo++
      return {
        index: list.length - i,
        kind: m.kind as 'snapshot' | 'revision' | 'now',
        label: m.kind === 'snapshot' ? m.snapshot.name || tickLabel(m.at) : tickLabel(m.at),
        day: starts[i] ? dayLabel(m.at) : '',
        dayNo,
        title: momentTitle(m) + ' · ' + shortDateTime(m.at),
      }
    })
    return [...items, { index: 0, kind: 'now' as const, label: 'Now', day: '', dayNo, title: 'Now: the current text' }]
  }, [list])
  const days = bar.filter((b) => b.day).length
  // Every label fits up to about 24 entries. Above that, the bar labels about 12 of them, the selected one, and now.
  const labelEvery = bar.length > 24 ? Math.ceil(bar.length / 12) : 1
  const dayEvery = days > 24 ? Math.ceil(days / 12) : 1
  const snapCount = snaps?.length ?? 0

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault()
      go(index + 1)
    } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault()
      go(index - 1)
    } else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(count - 1)
  }

  const cardText = (i: number) => (i === 0 ? currentText : texts[list[i - 1]?.key ?? ''])
  const selectedText = selected ? texts[selected.key] : undefined
  const restoreLabel = selected?.kind === 'revision' ? 'Restore this version' : 'Restore this snapshot'

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          className="fixed inset-0 z-50 flex flex-col bg-[radial-gradient(ellipse_at_top,#334155_0%,#0f172a_55%,#020617_100%)] text-slate-100 outline-none"
          onKeyDown={onKeyDown}
          // The view itself takes the focus, so the arrow keys work at once and no button shows a focus ring.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).focus()
          }}
          tabIndex={-1}
          aria-describedby={undefined}
          data-testid="time-machine"
        >
          <DialogPrimitive.Title className="sr-only">Time Machine</DialogPrimitive.Title>
          <div className="flex min-h-0 flex-1">
            <div className="relative flex min-w-0 flex-1 flex-col items-center px-4 pt-6 sm:px-10">
              <div className="mb-2 flex items-center gap-2">
                <Button size="icon" variant="ghost" className="text-slate-100 hover:bg-white/10 hover:text-white" aria-label="Older" disabled={index >= count - 1} onClick={() => go(index + 1)}>
                  <ChevronUp className="size-5" />
                </Button>
                <Button size="icon" variant="ghost" className="text-slate-100 hover:bg-white/10 hover:text-white" aria-label="Newer" disabled={index === 0} onClick={() => go(index - 1)}>
                  <ChevronDown className="size-5" />
                </Button>
              </div>
              <div className="relative w-full max-w-[860px] flex-1">
                {Array.from({ length: count }, (_, i) => {
                  const distance = i - index
                  if (distance < -1 || distance > VISIBLE) return null
                  const m = i > 0 ? list[i - 1] : undefined
                  const text = cardText(i)
                  const front = distance === 0
                  const Icon = m?.kind === 'revision' ? History : m?.kind === 'snapshot' && m.snapshot.kind === 'interval' ? Timer : Camera
                  return (
                    <div
                      key={m?.key ?? 'now'}
                      className={cn(
                        'absolute inset-x-0 bottom-0 flex origin-top flex-col overflow-hidden rounded-lg border border-black/10 bg-background text-foreground shadow-2xl transition-[transform,opacity] duration-300 ease-out',
                        !front && 'cursor-pointer',
                      )}
                      style={{ top: VISIBLE * STEP, ...cardStyle(distance) }}
                      onClick={front ? undefined : () => go(i)}
                      data-testid={front ? 'tm-front' : 'tm-card'}
                      data-kind={m?.kind ?? 'now'}
                      aria-hidden={!front}
                    >
                      <div className={cn('flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm', m?.kind === 'revision' ? 'bg-background' : 'bg-muted/60')}>
                        {m && <Icon className={cn('size-4 shrink-0', m.kind === 'revision' ? 'text-muted-foreground' : 'text-sky-600 dark:text-sky-400')} />}
                        <span className={cn('truncate', m?.kind === 'revision' ? 'text-muted-foreground' : 'font-medium')}>{m ? momentTitle(m) : 'Now'}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{m ? momentSub(m) : 'Current text'}</span>
                      </div>
                      {front && (
                        <div className="min-h-0 flex-1 overflow-auto px-6 py-6 sm:px-10">
                          {text === undefined ? <p className="text-sm text-muted-foreground">Loading…</p> : <Preview source={text} />}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              {diffOpen && selected && (
                <div className="absolute inset-y-4 right-4 z-[200] flex w-[min(760px,calc(100%-2rem))] flex-col rounded-lg border bg-background text-foreground shadow-2xl" data-testid="tm-diff">
                  <div className="flex items-center gap-2 border-b px-3 py-2">
                    <span className="truncate text-sm font-medium">Changes since “{momentTitle(selected)}”</span>
                    <Tabs value={diffView} onValueChange={(v) => setDiffView(v as 'structure' | 'text')} className="ml-auto">
                      <TabsList className="h-7">
                        <TabsTrigger value="structure" className="px-2 text-xs">
                          Structure
                        </TabsTrigger>
                        <TabsTrigger value="text" className="px-2 text-xs">
                          Text
                        </TabsTrigger>
                      </TabsList>
                    </Tabs>
                    <Button size="icon" variant="ghost" className="size-7" aria-label="Close the comparison" onClick={() => setDiffOpen(false)}>
                      <X className="size-4" />
                    </Button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">
                    {selectedText === undefined ? (
                      <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
                    ) : selectedText === currentText ? (
                      <p className="mt-3 text-sm text-muted-foreground">The current text is the same as this {selected.kind === 'snapshot' ? 'snapshot' : 'version'}.</p>
                    ) : diffView === 'structure' ? (
                      <StructureDiffView older={selectedText} newer={currentText} />
                    ) : (
                      <SideBySideDiff older={selectedText} newer={currentText} olderLabel={momentTitle(selected)} newerLabel="Now" />
                    )}
                  </div>
                </div>
              )}
            </div>
            <nav className="hidden w-32 shrink-0 flex-col py-6 pr-4 sm:flex" aria-label="Time bar" data-testid="tm-bar">
              <div className="flex min-h-0 flex-1 flex-col justify-between">
                {bar.map((b, i) => {
                  const active = b.index === index
                  // With edit sessions, snapshots keep their names while they are few, and sessions show their day.
                  const namedSnapshot = sessions && b.kind === 'snapshot' && snapCount <= 24
                  const showDay = sessions && !namedSnapshot && b.day !== '' && b.dayNo % dayEvery === 0
                  const labelled = active || b.index === 0 || namedSnapshot || (sessions ? showDay : i % labelEvery === 0)
                  const label = !active && showDay ? b.day : b.label
                  return (
                    <button
                      key={b.index}
                      className="group flex min-h-0 items-center justify-end gap-2 text-right"
                      title={b.title}
                      aria-label={b.title}
                      aria-current={active ? 'true' : undefined}
                      data-kind={b.kind}
                      onClick={() => go(b.index)}
                    >
                      <span className={cn('truncate text-[11px] text-slate-400 group-hover:text-white', active && 'font-semibold text-white', !labelled && 'hidden group-hover:inline')}>{label}</span>
                      <span
                        className={cn(
                          'h-0.5 shrink-0 rounded transition-all group-hover:w-6 group-hover:bg-white',
                          active ? 'w-8 bg-sky-400' : b.kind === 'revision' ? 'w-2 bg-slate-600' : sessions && b.kind === 'snapshot' ? 'w-5 bg-sky-500/70' : 'w-4 bg-slate-500',
                        )}
                      />
                    </button>
                  )
                })}
              </div>
            </nav>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/30 px-4 py-3">
            <DialogPrimitive.Close asChild>
              <Button variant="secondary" size="sm">
                Close
              </Button>
            </DialogPrimitive.Close>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <Switch checked={sessions} onCheckedChange={toggleSessions} aria-label="Show edit sessions" />
              Show edit sessions
            </label>
            <div className="min-w-0 flex-1 text-center text-sm" aria-live="polite" data-testid="tm-selected">
              {loading ? (
                'Loading…'
              ) : selected ? (
                <>
                  <span className="font-medium">{momentTitle(selected)}</span>
                  <span className="text-slate-400"> · {shortDateTime(selected.at)}</span>
                </>
              ) : list.length === 0 ? (
                sessions ? 'This document has no snapshots or edit sessions yet.' : 'This document has no snapshots yet.'
              ) : (
                <span>Now · press ↑ or the arrows at the top to go back in time</span>
              )}
            </div>
            {selected && (
              <>
                <Button size="sm" variant={diffOpen ? 'default' : 'secondary'} onClick={() => setDiffOpen(!diffOpen)}>
                  <Columns2 className="size-4" /> Compare with now
                </Button>
                {canRestore && (
                  <Button size="sm" onClick={restore}>
                    <RotateCcw className="size-4" /> {restoreLabel}
                  </Button>
                )}
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
