import { useMemo, useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { structureDiff, summaryText, type Op } from '@/lib/structdiff'
import { cn } from '@/lib/utils'

const blockText = 'whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed'

function Path({ path }: { path: string[] }) {
  return <div className="mt-3 truncate text-[11px] font-medium text-muted-foreground">{path.length ? path.join(' › ') : 'Top of the document'}</div>
}

function OpView({ op }: { op: Op }) {
  const b = op.block
  switch (op.kind) {
    case 'added':
      return (
        <div className={cn(blockText, 'rounded border-l-2 border-emerald-500 bg-emerald-500/10 px-2 py-1')} data-op="added">
          {b.kind === 'heading' && <span className="mr-1 font-sans text-[10px] font-semibold text-emerald-700 uppercase dark:text-emerald-300">New section</span>}
          {b.text}
        </div>
      )
    case 'removed':
      return (
        <div className={cn(blockText, 'rounded border-l-2 border-red-500 bg-red-500/10 px-2 py-1 text-red-800 line-through decoration-red-500/50 dark:text-red-300')} data-op="removed">
          {b.text}
        </div>
      )
    case 'moved':
      return (
        <div className={cn(blockText, 'rounded border-l-2 border-sky-500 bg-sky-500/10 px-2 py-1')} data-op="moved">
          <div className="mb-0.5 flex items-center gap-1 font-sans text-[10px] font-semibold text-sky-700 dark:text-sky-300">
            <ArrowRightLeft className="size-3" /> Moved from {op.old?.path.length ? op.old.path.join(' › ') : 'the top of the document'}
          </div>
          <div className="line-clamp-4">{b.text}</div>
        </div>
      )
    case 'changed':
      if (b.kind === 'heading')
        return (
          <div className="rounded border-l-2 border-amber-500 bg-amber-500/10 px-2 py-1 text-xs" data-op="changed">
            Section renamed{op.moved ? ' and moved' : ''}: <span className="line-through">{op.old?.title}</span> → <span className="font-medium">{b.title}</span>
          </div>
        )
      return (
        <div className={cn(blockText, 'rounded border-l-2 border-amber-500 bg-card px-2 py-1')} data-op="changed">
          {op.moved && (
            <div className="mb-0.5 flex items-center gap-1 font-sans text-[10px] font-semibold text-sky-700 dark:text-sky-300">
              <ArrowRightLeft className="size-3" /> Changed and moved from {op.old?.path.length ? op.old.path.join(' › ') : 'the top of the document'}
            </div>
          )}
          {op.parts?.map((p, i) =>
            p.added ? (
              <ins key={i} className="bg-emerald-500/20 text-emerald-800 no-underline dark:text-emerald-200">
                {p.value}
              </ins>
            ) : p.removed ? (
              <del key={i} className="bg-red-500/20 text-red-800 decoration-red-500/60 dark:text-red-200">
                {p.value}
              </del>
            ) : (
              <span key={i}>{p.value}</span>
            ),
          )}
        </div>
      )
    default:
      return null
  }
}

// StructureDiffView compares two texts section by section: added, removed, changed and moved blocks,
// with a word diff inside each changed block. Unchanged blocks fold into a count.
export function StructureDiffView({ older, newer }: { older: string; newer: string }) {
  const { ops, summary } = useMemo(() => structureDiff(older, newer), [older, newer])
  const [showSame, setShowSame] = useState(false)

  const rows: React.ReactNode[] = []
  let lastPath: string | null = null
  let same = 0
  const flushSame = (key: string) => {
    if (same > 0 && !showSame) {
      rows.push(
        <div key={key} className="py-1 text-[11px] text-muted-foreground" data-testid="structure-same">
          {same === 1 ? '1 unchanged block' : `${same} unchanged blocks`}
        </div>,
      )
    }
    same = 0
  }
  ops.forEach((op, i) => {
    if (op.kind === 'same' && !showSame) {
      same++
      return
    }
    flushSame('s' + i)
    const path = (op.block.kind === 'heading' ? [...op.block.path, op.block.title ?? ''] : op.block.path).join('\u0000')
    if (path !== lastPath && op.block.kind !== 'heading') rows.push(<Path key={'p' + i} path={op.block.path} />)
    lastPath = path
    rows.push(
      <div key={i} className={op.block.kind === 'heading' ? 'mt-3' : 'mt-1'}>
        {op.kind === 'same' ? <div className={cn(blockText, 'px-2 py-1 text-muted-foreground')}>{op.block.text}</div> : <OpView op={op} />}
      </div>,
    )
  })
  flushSame('end')

  return (
    <div className="mt-2" data-testid="structure-diff">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium" data-testid="structure-summary">
          {summaryText(summary)}
        </span>
        <button className="ml-auto text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setShowSame(!showSame)}>
          {showSame ? 'Hide unchanged blocks' : 'Show unchanged blocks'}
        </button>
      </div>
      <div className="mt-1 max-h-96 overflow-auto rounded-md border bg-card/50 p-2">{rows}</div>
    </div>
  )
}
