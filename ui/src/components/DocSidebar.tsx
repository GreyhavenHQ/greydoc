import { useEffect } from 'react'
import { PanelLeft } from 'lucide-react'
import { DocTree, type DocTreeProps } from '@/components/DocTree'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { treeOn } from '@/lib/api'
import { useMe } from '@/lib/me'
import { isMac } from '@/lib/shortcuts'
import { setSidebar, toggleSidebar, useSidebar } from '@/lib/sidebar'
import { cn } from '@/lib/utils'

const shortcut = isMac ? '⌘\\' : 'Ctrl+\\'

// SidebarToggle shows or hides the document tree. It goes in the page header, left of the logo.
export function SidebarToggle({ className }: { className?: string }) {
  const { me } = useMe()
  const { open } = useSidebar()
  if (!me?.authenticated || !treeOn(me)) return null
  return (
    <Button variant="ghost" size="icon" className={cn('-ml-1 size-8', className)} aria-label={`Toggle the document tree (${shortcut})`} title={`Documents (${shortcut})`} onClick={toggleSidebar} aria-pressed={open}>
      <PanelLeft className="size-4" />
    </Button>
  )
}

// DocSidebar is the document tree at the left of a page: a resizable panel on wide screens and a drawer on narrow ones.
// className places the panel, for example sticky under a sticky header.
export function DocSidebar({ className, ...tree }: DocTreeProps & { className?: string }) {
  const { me } = useMe()
  const { open, width, sheet } = useSidebar()
  const on = !!me?.authenticated && treeOn(me)

  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Backslash' || e.key === '\\') && (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [on])

  // The tree is off until the user turns it on in Settings.
  if (!on) return null

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    const move = (ev: PointerEvent) => setSidebar({ width: startW + ev.clientX - startX })
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.removeProperty('cursor')
      document.body.style.removeProperty('user-select')
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <>
      {open && (
        <aside
          className={cn('relative hidden shrink-0 flex-col border-r bg-muted/20 md:flex', className)}
          style={{ width }}
          aria-label="Document tree"
          data-testid="doc-sidebar"
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <DocTree {...tree} />
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the document tree"
            className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-primary/20"
            onPointerDown={startResize}
            onDoubleClick={() => setSidebar({ width: 264 })}
          />
        </aside>
      )}
      <Sheet open={sheet} onOpenChange={(o) => setSidebar({ sheet: o })}>
        <SheetContent side="left" className="w-72 overflow-y-auto p-0">
          <SheetTitle className="sr-only">Documents</SheetTitle>
          <SheetDescription className="sr-only">My documents and the documents shared with you</SheetDescription>
          <div className="pt-10">
            <DocTree {...tree} onNavigate={() => setSidebar({ sheet: false })} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
