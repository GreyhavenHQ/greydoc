import { useState } from 'react'
import { toast } from 'sonner'
import { AccessChanges } from '@/components/MoveDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import type { DragItems } from '@/lib/dragMove'
import { summarizeChanges, type AccessChange } from '@/lib/folders'
import { notifyTreeChanged } from '@/lib/sidebar'
import { undoTarget } from '@/lib/tree'

// A planned move: what the drag dropped where, and where Undo takes it back.
interface MovePlan {
  body: { notes: string[]; folders: string[]; to: string }
  label: string
  destName: string
  undo: string | null
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

// useMoveDrop moves dropped items. It moves at once when nobody gains or loses access, with Undo in the message.
// Otherwise it shows the changes and waits for a confirm. onMoved gets the folder id, empty for the top level.
// Put dialog in the page.
export function useMoveDrop(onMoved?: (to: string) => void) {
  const [confirmMove, setConfirmMove] = useState<(MovePlan & { summary: ReturnType<typeof summarizeChanges> }) | null>(null)

  const commit = async (p: MovePlan) => {
    try {
      await api.post('/api/move', p.body)
      onMoved?.(p.body.to)
      notifyTreeChanged()
      const undo = p.undo
      toast.success(`Moved ${p.label} to ${p.destName}`, {
        action:
          undo === null
            ? undefined
            : {
                label: 'Undo',
                onClick: () => api.post('/api/move', { ...p.body, to: undo }).then(notifyTreeChanged, (e: unknown) => toast.error(message(e))),
              },
      })
    } catch (e) {
      toast.error(message(e))
    }
  }

  const drop = async (items: DragItems, to: string, destName: string) => {
    const plan: MovePlan = { body: { notes: items.notes, folders: items.folders, to }, label: items.label, destName, undo: undoTarget(items.parent) }
    try {
      const dry = await api.post<{ changes: AccessChange[] }>('/api/move', { ...plan.body, dry_run: true })
      const summary = summarizeChanges(dry.changes)
      if (summary.lost.length || summary.gained.length) setConfirmMove({ ...plan, summary })
      else await commit(plan)
    } catch (e) {
      toast.error(message(e))
    }
  }

  const dialog = (
    <Dialog open={!!confirmMove} onOpenChange={(o) => !o && setConfirmMove(null)}>
      <DialogContent className="sm:max-w-md" data-testid="drop-confirm">
        <DialogHeader>
          <DialogTitle>
            Move {confirmMove?.label} to {confirmMove?.destName}?
          </DialogTitle>
          <DialogDescription>Each item keeps its own sharing. It loses the access of its old folder and gets the access of the new one.</DialogDescription>
        </DialogHeader>
        <div className="text-sm">{confirmMove && <AccessChanges summary={confirmMove.summary} />}</div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setConfirmMove(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const p = confirmMove
              setConfirmMove(null)
              if (p) void commit(p)
            }}
          >
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { drop, dialog }
}
