import { useEffect, useMemo, useState } from 'react'
import { statsLabel, textStats } from '@/lib/textstats'

// LARGE_TEXT is the length above which the count waits for a pause in typing. A count of the
// maximum document (1,000,000 characters) takes about 40 ms, too long to run on each edit.
const LARGE_TEXT = 200_000
const LARGE_TEXT_DELAY = 1000

// TextStatsBar shows the character and word count of the document at the bottom of the editor page,
// and the count of the selection when there is one.
export function TextStatsBar({ text, selected }: { text: string; selected?: string }) {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    // A small text is counted at once. settled follows it, so a text that grows large shows its last count.
    if (text.length <= LARGE_TEXT) return setSettled(text)
    const t = setTimeout(() => setSettled(text), LARGE_TEXT_DELAY)
    return () => clearTimeout(t)
  }, [text])
  const counted = text.length <= LARGE_TEXT ? text : settled
  const all = useMemo(() => statsLabel(textStats(counted)), [counted])
  const sel = useMemo(() => (selected ? statsLabel(textStats(selected)) : ''), [selected])
  return (
    <footer
      className="flex h-7 shrink-0 items-center justify-end gap-3 border-t px-3 text-xs text-muted-foreground tabular-nums"
      title="Counted in the Markdown source"
      data-testid="text-stats"
    >
      {sel && (
        <span data-testid="text-stats-selection">
          Selected: {sel}
        </span>
      )}
      <span data-testid="text-stats-total">{all}</span>
    </footer>
  )
}
