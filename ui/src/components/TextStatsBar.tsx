import { useMemo } from 'react'
import { statsLabel, textStats } from '@/lib/textstats'

// TextStatsBar shows the character and word count of the document at the bottom of the editor page,
// and the count of the selection when there is one.
export function TextStatsBar({ text, selected }: { text: string; selected?: string }) {
  const all = useMemo(() => statsLabel(textStats(text)), [text])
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
