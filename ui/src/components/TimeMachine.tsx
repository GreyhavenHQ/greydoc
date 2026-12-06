import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronDown, ChevronUp, Columns2, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SideBySideDiff } from '@/components/SideBySideDiff'
import { StructureDiffView } from '@/components/StructureDiff'
import { Preview } from '@/render/Preview'
import { api, withShare } from '@/lib/api'
import { shortDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { listSnapshots, restoreSnapshot, snapshotDiff, snapshotTitle, type Snapshot, type SnapshotDiff } from '@/lib/snapshots'

// VISIBLE is how many cards the stack shows behind the selected one.
const VISIBLE = 6
// STEP and SHRINK place each card behind the selected one: higher by STEP pixels and smaller by SHRINK.
const STEP = 22
const SHRINK = 0.04

// tickLabel is the short time of an unnamed snapshot on the time bar: the time for today, the date otherwise.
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

interface TimeMachineProps {
  alias: string
  open: boolean
  onOpenChange: (o: boolean) => void
  // currentText is the live text, shown as "Now" at the front of the stack.
  currentText: string
  canRestore: boolean
}

// TimeMachine shows the document and its snapshots as a stack of pages going back in time,
// with a time bar to jump to a snapshot. The selected snapshot can be compared with now or restored.
export function TimeMachine({ alias, open, onOpenChange, currentText, canRestore }: TimeMachineProps) {
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const requested = useRef(new Set<string>())
  const [index, setIndex] = useState(0)
  const [diff, setDiff] = useState<SnapshotDiff | null>(null)
  const [diffOpen, setDiffOpen] = useState(false)
  const [diffView, setDiffView] = useState<'structure' | 'text'>('structure')

  useEffect(() => {
    if (!open) return
    setIndex(0)
    setDiffOpen(false)
    setSnaps(null)
    listSnapshots(alias)
      .then((r) => setSnaps(r.snapshots))
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  }, [open, alias])

  const count = (snaps?.length ?? 0) + 1
  const selected = index > 0 ? snaps?.[index - 1] : undefined

  // Load the text of the selected snapshot and the next older one, so stepping back is quick.
  useEffect(() => {
    if (!open || !snaps) return
    for (const s of [snaps[index - 1], snaps[index]]) {
      if (!s || requested.current.has(s.id)) continue
      requested.current.add(s.id)
      api
        .get<Snapshot>(withShare(`/api/notes/${alias}/snapshots/${s.id}`))
        .then((full) => setTexts((t) => ({ ...t, [s.id]: full.text ?? '' })))
        .catch(() => requested.current.delete(s.id))
    }
  }, [open, snaps, index, alias])

  useEffect(() => {
    setDiff(null)
    if (!diffOpen || !selected) return
    snapshotDiff(alias, selected.id)
      .then(setDiff)
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  }, [diffOpen, selected, alias])

  const go = useCallback((i: number) => setIndex(Math.max(0, Math.min(count - 1, i))), [count])

  const restore = async () => {
    if (!selected) return
    if (!confirm(`Replace the current text with the snapshot “${snapshotTitle(selected)}”? The change is recorded in the timeline.`)) return
    try {
      await restoreSnapshot(alias, selected.id)
      toast.success('Snapshot restored')
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  // The time bar lists the oldest snapshot first and now last, as the stack goes back in time upwards.
  const bar = useMemo(() => {
    const items = [...(snaps ?? [])].reverse().map((s, i, all) => ({ index: all.length - i, label: s.name || tickLabel(s.created_at), title: snapshotTitle(s) + ' · ' + shortDateTime(s.created_at) }))
    return [...items, { index: 0, label: 'Now', title: 'Now: the current text' }]
  }, [snaps])
  // Every label fits up to about 24 entries. Above that, the bar labels about 12 of them, the selected one, and now.
  const labelEvery = bar.length > 24 ? Math.ceil(bar.length / 12) : 1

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

  const cardText = (i: number) => (i === 0 ? currentText : texts[snaps?.[i - 1]?.id ?? ''])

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
                  const snap = i > 0 ? snaps?.[i - 1] : undefined
                  const text = cardText(i)
                  const front = distance === 0
                  return (
                    <div
                      key={snap?.id ?? 'now'}
                      className={cn(
                        'absolute inset-x-0 bottom-0 flex origin-top flex-col overflow-hidden rounded-lg border border-black/10 bg-background text-foreground shadow-2xl transition-[transform,opacity] duration-300 ease-out',
                        !front && 'cursor-pointer',
                      )}
                      style={{ top: VISIBLE * STEP, ...cardStyle(distance) }}
                      onClick={front ? undefined : () => go(i)}
                      data-testid={front ? 'tm-front' : 'tm-card'}
                      aria-hidden={!front}
                    >
                      <div className="flex shrink-0 items-center gap-2 border-b bg-muted/60 px-4 py-2 text-sm">
                        <span className="truncate font-medium">{snap ? snapshotTitle(snap) : 'Now'}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                          {snap ? `${snap.kind === 'interval' ? 'Automatic · ' : ''}${shortDateTime(snap.created_at)}` : 'Current text'}
                        </span>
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
                    <span className="truncate text-sm font-medium">Changes since “{snapshotTitle(selected)}”</span>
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
                    {!diff ? (
                      <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
                    ) : !diff.patch ? (
                      <p className="mt-3 text-sm text-muted-foreground">The current text is the same as this snapshot.</p>
                    ) : diffView === 'structure' ? (
                      <StructureDiffView older={diff.base} newer={diff.other} />
                    ) : (
                      <SideBySideDiff older={diff.base} newer={diff.other} olderLabel={snapshotTitle(selected)} newerLabel="Now" />
                    )}
                  </div>
                </div>
              )}
            </div>
            <nav className="hidden w-32 shrink-0 flex-col py-6 pr-4 sm:flex" aria-label="Time bar" data-testid="tm-bar">
              <div className="flex min-h-0 flex-1 flex-col justify-between">
                {bar.map((b, i) => {
                  const active = b.index === index
                  const labelled = active || b.index === 0 || i % labelEvery === 0
                  return (
                    <button
                      key={b.index}
                      className="group flex min-h-0 items-center justify-end gap-2 text-right"
                      title={b.title}
                      aria-label={b.title}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => go(b.index)}
                    >
                      <span className={cn('truncate text-[11px] text-slate-400 group-hover:text-white', active && 'font-semibold text-white', !labelled && 'hidden group-hover:inline')}>{b.label}</span>
                      <span className={cn('h-0.5 shrink-0 rounded bg-slate-500 transition-all group-hover:w-6 group-hover:bg-white', active ? 'w-8 bg-sky-400' : 'w-4')} />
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
            <div className="min-w-0 flex-1 text-center text-sm" aria-live="polite" data-testid="tm-selected">
              {snaps === null ? (
                'Loading…'
              ) : selected ? (
                <>
                  <span className="font-medium">{snapshotTitle(selected)}</span>
                  <span className="text-slate-400"> · {shortDateTime(selected.created_at)}</span>
                </>
              ) : snaps.length === 0 ? (
                'This document has no snapshots yet.'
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
                    <RotateCcw className="size-4" /> Restore this snapshot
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
