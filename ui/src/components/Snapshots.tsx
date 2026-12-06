import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/lib/api'
import { shortDateTime } from '@/lib/time'
import {
  createSnapshot,
  intervalPresets,
  listSnapshots,
  MAX_INTERVAL,
  MIN_INTERVAL,
  pruneCount,
  saveSnapshotSettings,
  type SnapshotSettings,
} from '@/lib/snapshots'

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

// TakeSnapshotDialog asks for an optional name and takes a snapshot of the current text.
export function TakeSnapshotDialog({ alias, open, onOpenChange, onTaken }: { alias: string; open: boolean; onOpenChange: (o: boolean) => void; onTaken: () => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    setName('')
    setError('')
  }, [open])

  const take = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await createSnapshot(alias, name)
      toast.success(r.pruned ? `Snapshot taken. ${r.pruned} old interval snapshot${r.pruned === 1 ? ' was' : 's were'} deleted.` : 'Snapshot taken')
      onTaken()
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="take-snapshot">
        <DialogHeader>
          <DialogTitle>Take snapshot</DialogTitle>
          <DialogDescription>A snapshot keeps a copy of the current text. It shows in the timeline until someone deletes it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={take} className="space-y-2">
          <Label htmlFor="snapshot-name">Name (optional)</Label>
          <Input id="snapshot-name" value={name} maxLength={200} placeholder="For example: Sent to review" onChange={(e) => setName(e.target.value)} autoFocus />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              Take snapshot
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const CUSTOM = 'custom'

// SnapshotSettingsDialog sets the interval schedule and the maximum number of snapshots of one document.
export function SnapshotSettingsDialog({ alias, open, onOpenChange, onSaved }: { alias: string; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [settings, setSettings] = useState<SnapshotSettings | null>(null)
  const [count, setCount] = useState(0)
  const [choice, setChoice] = useState('0')
  const [minutes, setMinutes] = useState('30')
  const [max, setMax] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    setSettings(null)
    listSnapshots(alias)
      .then((r) => {
        setSettings(r.settings)
        setCount(r.snapshots.length)
        setMax(String(r.settings.max))
        const preset = intervalPresets.some(([s]) => s === r.settings.interval_seconds)
        setChoice(preset ? String(r.settings.interval_seconds) : CUSTOM)
        if (!preset) setMinutes(String(Math.round(r.settings.interval_seconds / 60)))
      })
      .catch((e) => setError(errorMessage(e)))
  }, [open, alias])

  const interval = choice === CUSTOM ? Math.round(Number(minutes) * 60) : Number(choice)
  const maxNumber = Number(max)
  const limit = settings?.max_limit ?? 1
  const intervalOK = interval === 0 || (Number.isFinite(interval) && interval >= MIN_INTERVAL && interval <= MAX_INTERVAL)
  const maxOK = Number.isInteger(maxNumber) && maxNumber >= 1 && maxNumber <= limit
  const deletes = maxOK ? pruneCount(count, maxNumber) : 0

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!intervalOK || !maxOK) return
    if (deletes > 0 && !confirm(`The new maximum deletes the ${deletes} oldest snapshot${deletes === 1 ? '' : 's'}, interval snapshots first. Continue?`)) return
    setBusy(true)
    setError('')
    try {
      const r = await saveSnapshotSettings(alias, interval, maxNumber)
      toast.success(r.pruned ? `Snapshot settings saved. ${r.pruned} snapshot${r.pruned === 1 ? ' was' : 's were'} deleted.` : 'Snapshot settings saved')
      onSaved()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="snapshot-settings">
        <DialogHeader>
          <DialogTitle>Snapshot settings</DialogTitle>
          <DialogDescription>These settings apply to this document for everyone who can edit it.</DialogDescription>
        </DialogHeader>
        {settings && (
          <form onSubmit={save} className="space-y-4 text-sm">
            <div className="space-y-2">
              <Label htmlFor="snapshot-interval">Automatic snapshots</Label>
              <Select value={choice} onValueChange={setChoice}>
                <SelectTrigger id="snapshot-interval" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {intervalPresets.map(([s, label]) => (
                    <SelectItem key={s} value={String(s)}>
                      {label}
                    </SelectItem>
                  ))}
                  <SelectItem value={CUSTOM}>Custom</SelectItem>
                </SelectContent>
              </Select>
              {choice === CUSTOM && (
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Every</span>
                  <Input type="number" min={5} className="w-24" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-label="Minutes between snapshots" />
                  <span className="text-muted-foreground">minutes</span>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                The schedule takes a snapshot only when the text changed since the latest snapshot.
                {settings.interval_seconds > 0 && settings.next_at ? ` Next check: ${shortDateTime(settings.next_at)}.` : ''}
              </p>
              {!intervalOK && <p className="text-xs text-destructive">Choose at least 5 minutes and at most 365 days.</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="snapshot-max">Maximum number of snapshots</Label>
              <Input id="snapshot-max" type="number" min={1} max={limit} className="w-28" value={max} onChange={(e) => setMax(e.target.value)} />
              <p className="text-xs text-muted-foreground" data-testid="snapshot-usage">
                {count} of {maxOK ? maxNumber : settings.max} used. At the maximum, a new snapshot deletes the oldest interval snapshot. The highest value on this server is {limit}.
              </p>
              {!maxOK && <p className="text-xs text-destructive">Type a number from 1 to {limit}.</p>}
              {deletes > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Saving deletes the {deletes} oldest snapshot{deletes === 1 ? '' : 's'}.
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={busy || !intervalOK || !maxOK}>
                Save
              </Button>
            </DialogFooter>
          </form>
        )}
        {!settings && error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
