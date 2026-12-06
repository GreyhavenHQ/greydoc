import { cn } from '@/lib/utils'

// DiffView shows a unified diff with added and removed lines colored.
export function DiffView({ patch }: { patch: string }) {
  return (
    <pre className="mt-2 max-h-80 overflow-auto rounded-md border bg-card p-2 font-mono text-[11px] leading-relaxed">
      {patch.split('\n').map((line, i) => (
        <div
          key={i}
          className={cn(
            'whitespace-pre-wrap',
            line.startsWith('+') && 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
            line.startsWith('-') && 'bg-red-500/10 text-red-700 dark:text-red-300',
            line.startsWith('@@') && 'text-muted-foreground',
          )}
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}
