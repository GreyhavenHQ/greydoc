import { Fragment } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export interface MenuEntry {
  label: string
  icon: React.ReactNode
  onSelect: () => void
  destructive?: boolean
  // separated draws a line above the entry.
  separated?: boolean
}

// PointMenu is a menu anchored at a point on screen: where the user right-clicked, or under a ⋯ button.
export function PointMenu({
  x,
  y,
  entries,
  onClose,
  onCloseAutoFocus,
  testId,
}: {
  x: number
  y: number
  entries: MenuEntry[]
  onClose: () => void
  onCloseAutoFocus?: (e: Event) => void
  testId?: string
}) {
  return (
    <DropdownMenu key={`${x},${y}`} open modal={false} onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: x, top: y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52" data-testid={testId} onCloseAutoFocus={onCloseAutoFocus}>
        {entries.map((e) => (
          <Fragment key={e.label}>
            {e.separated && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={e.onSelect} className={cn(e.destructive && 'text-destructive')}>
              {e.icon}
              {e.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
