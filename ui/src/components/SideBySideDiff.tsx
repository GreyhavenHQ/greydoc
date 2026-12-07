import { Fragment, useMemo, useState } from 'react'
import { fold, sideBySide, type Row } from '@/lib/sidediff'
import { cn } from '@/lib/utils'

const cell = 'min-w-0 whitespace-pre-wrap break-words px-1.5 py-px'
const num = 'select-none px-1.5 py-px text-right text-muted-foreground/70 tabular-nums'

function Cells({ row, side }: { row: Row; side: 'left' | 'right' }) {
  const s = row[side]
  const removedSide = side === 'left'
  const tone =
    row.kind === 'same' || !s
      ? ''
      : removedSide
        ? 'bg-red-500/10 text-red-900 dark:text-red-200'
        : 'bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
  return (
    <>
      <div className={cn(num, !s && 'bg-muted/40', tone)}>{s?.no ?? ''}</div>
      <div className={cn(cell, !s && 'bg-muted/40', tone)} data-side={side}>
        {!s
          ? ''
          : row.kind === 'changed' && row.parts
            ? row.parts.map((p, i) =>
                p.added ? (
                  removedSide ? null : (
                    <mark key={i} className="rounded-sm bg-emerald-500/30 text-inherit">
                      {p.value}
                    </mark>
                  )
                ) : p.removed ? (
                  removedSide ? (
                    <mark key={i} className="rounded-sm bg-red-500/30 text-inherit">
                      {p.value}
                    </mark>
                  ) : null
                ) : (
                  <span key={i}>{p.value}</span>
                ),
              )
            : s.text || ' '}
      </div>
    </>
  )
}

// SideBySideDiff shows the older text on the left and the newer text on the right, row by row,
// with the changed words marked. Long runs of unchanged lines fold into a button that opens them.
export function SideBySideDiff({ older, newer, olderLabel, newerLabel }: { older: string; newer: string; olderLabel: string; newerLabel: string }) {
  const rows = useMemo(() => sideBySide(older, newer), [older, newer])
  const items = useMemo(() => fold(rows), [rows])
  // The opened folds belong to one diff. Another diff starts with all folds closed.
  const [state, setState] = useState<{ rows: Row[]; opened: Set<number> }>({ rows, opened: new Set() })
  const opened = state.rows === rows ? state.opened : new Set<number>()
  return (
    <div className="mt-2 max-h-[28rem] overflow-auto rounded-md border bg-card font-mono text-[11px] leading-relaxed" data-testid="side-by-side">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="sticky top-0 z-10 col-span-2 truncate border-b bg-muted px-2 py-1 font-sans text-[11px] font-medium">{olderLabel}</div>
        <div className="sticky top-0 z-10 col-span-2 truncate border-b border-l bg-muted px-2 py-1 font-sans text-[11px] font-medium">{newerLabel}</div>
        {items.map((it, i) =>
          'row' in it ? (
            <Fragment key={i}>
              <Cells row={it.row} side="left" />
              <div className="contents [&>*:first-child]:border-l">
                <Cells row={it.row} side="right" />
              </div>
            </Fragment>
          ) : opened.has(i) ? (
            <Fragment key={i}>
              {it.rows.map((row, k) => (
                <Fragment key={k}>
                  <Cells row={row} side="left" />
                  <div className="contents [&>*:first-child]:border-l">
                    <Cells row={row} side="right" />
                  </div>
                </Fragment>
              ))}
            </Fragment>
          ) : (
            <button
              key={i}
              className="col-span-4 border-y bg-muted/50 py-0.5 font-sans text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setState({ rows, opened: new Set(opened).add(i) })}
              data-testid="side-by-side-fold"
            >
              {it.fold === 1 ? 'Show 1 unchanged line' : `Show ${it.fold} unchanged lines`}
            </button>
          ),
        )}
      </div>
    </div>
  )
}
