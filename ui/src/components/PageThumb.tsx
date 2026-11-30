import { useMemo } from 'react'
import { renderMarkdown } from '@/render/markdown'

// thumbHtml renders the start of a document for a thumbnail. Images are left out, so a page of cards loads no uploads.
export function thumbHtml(text: string): string {
  if (!text.trim()) return ''
  return renderMarkdown(text).html.replace(/<img\b[^>]*>/gi, '')
}

// PageThumb shows the top of a document as a small page, as the document cards of Google Docs do.
// The page renders at full size and is scaled to a quarter, so it looks like the real document.
export function PageThumb({ text }: { text: string }) {
  const html = useMemo(() => thumbHtml(text), [text])
  return (
    <div aria-hidden inert className="pointer-events-none h-36 overflow-hidden border-b bg-muted/40 px-5 pt-4 select-none" data-testid="page-thumb">
      <div className="h-full overflow-hidden rounded-t-sm border border-b-0 bg-background shadow-sm">
        <div className="markdown-body w-[400%] origin-top-left scale-25 px-12 py-10" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  )
}
