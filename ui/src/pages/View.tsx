import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Preview } from '@/render/Preview'
import { useNote } from '@/lib/useNote'
import { docWidth, docWidthPx, extractTitle, type DocWidth } from '@/lib/meta'
import { loginHref, useMe } from '@/lib/me'
import { download, fileName, standaloneHTML } from '@/export/html'
import { hydrateMermaid } from '@/render/mermaid'
import { renderMarkdown } from '@/render/markdown'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { WithToc } from '@/components/TocSidebar'
import { takeBoot } from '@/lib/boot'
import { paperSize, type Paper } from '@/export/paper'
import { pageRule, printWhenReady } from '@/export/print'
import { Button } from '@/components/ui/button'

// PrintExport shows only the document, in the light theme, and opens the print dialog when it is ready.
function PrintExport({ text, width, paper }: { text: string; width: DocWidth; paper: Paper }) {
  const ref = useRef<HTMLElement>(null)
  const started = useRef(false)
  const html = useMemo(() => renderMarkdown(text, { eagerImages: true }).html, [text])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const root = ref.current
    if (!root || started.current) return
    started.current = true
    root.innerHTML = html
    document.documentElement.classList.remove('dark')
    hydrateMermaid(root, { interactive: false, mode: 'light' })
      .then(() => printWhenReady(root))
      .finally(() => setReady(true))
  }, [html])

  return (
    <main className="mx-auto px-6 py-12 print:p-0" style={{ maxWidth: docWidthPx[width] + 48 }}>
      <style>{pageRule(paper)}</style>
      <div className="mb-6 flex items-center gap-3 text-sm text-muted-foreground print:hidden" data-testid="print-hint">
        {ready ? (
          <>
            To get a PDF file, choose Save as PDF in the print dialog.
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              Print
            </Button>
          </>
        ) : (
          'Preparing the print…'
        )}
      </div>
      <article ref={ref} className="markdown-body print-export" data-testid="print-export" />
    </main>
  )
}

// View is the read-only page for clients: the rendered note and nothing else.
export default function View({ alias: given }: { alias?: string } = {}) {
  const params = useParams()
  const alias = given ?? params.alias ?? ''
  const { note, text, error } = useNote(alias)
  const title = extractTitle(text) || note?.title || 'Untitled'
  const width = docWidth(text)
  const exported = useRef(false)
  const { me } = useMe()
  const kind = new URLSearchParams(location.search).get('export')
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    document.title = title
  }, [title])

  useEffect(() => {
    if ((kind !== 'html' && kind !== 'docx') || !note || !me || exported.current) return
    exported.current = true
    const label = kind === 'html' ? 'HTML file' : 'Word file'
    setStatus(`Preparing the ${label}…`)
    const box = document.createElement('article')
    box.className = 'markdown-body'
    box.style.cssText = `position:absolute;left:-10000px;top:0;width:${docWidthPx[width]}px`
    document.body.appendChild(box)
    box.innerHTML = renderMarkdown(text, { eagerImages: true }).html
    const build = async () => {
      await hydrateMermaid(box, { interactive: false, mode: 'light' })
      if (kind === 'html') {
        const { html, missed } = await standaloneHTML(title, box, width)
        download(fileName(title, '.html'), html, 'text/html')
        return missed ? (missed === 1 ? 'The HTML file links 1 image that it could not embed. It shows only online.' : `The HTML file links ${missed} images that it could not embed. They show only online.`) : null
      }
      const { toDocx } = await import('@/export/docx')
      const { blob, missed } = await toDocx(title, box, { paper: paperSize(me.prefs?.paper_size) })
      download(fileName(title, '.docx'), blob, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      return missed ? `The Word file does not have ${missed} ${missed === 1 ? 'image or diagram' : 'images or diagrams'} that it could not read.` : null
    }
    build()
      .then(setStatus)
      .catch((e) => setStatus('The export failed: ' + (e instanceof Error ? e.message : String(e))))
      .finally(() => box.remove())
  }, [kind, me, note, text, title, width])

  if (error) {
    if (error.status === 401) {
      location.href = loginHref()
      return null
    }
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{error.status === 404 ? 'This document does not exist.' : error.message}</div>
  }
  if (note && me && kind === 'pdf') return <PrintExport text={text} width={width} paper={paperSize(me.prefs?.paper_size)} />
  if (!note || (kind === 'pdf' && !me)) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner />
      </div>
    )
  }
  return (
    <main data-testid="view-page">
      <WithToc show width={width} inset={24}>
        <div className="px-6 py-12">
          {status && (
            <div className="mb-4 text-sm text-muted-foreground" data-testid="export-status">
              {status}
            </div>
          )}
          <Preview source={text} followHash />
        </div>
      </WithToc>
    </main>
  )
}

// ShortShare opens a view-only link of the form /v/<token>. The token alone names the note.
export function ShortShare() {
  const { token = '' } = useParams()
  const [first] = useState(() => {
    const b = takeBoot('share')
    return b && b.token === token ? b.alias : undefined
  })
  const [alias, setAlias] = useState<string | null | undefined>(first)
  useEffect(() => {
    if (first) return
    api
      .get<{ alias: string }>('/api/share/' + encodeURIComponent(token))
      .then((r) => setAlias(r.alias))
      .catch(() => setAlias(null))
  }, [token, first])
  if (alias === null) return <div className="flex h-screen items-center justify-center text-muted-foreground">This link does not exist or was revoked.</div>
  if (!alias) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner />
      </div>
    )
  }
  return <View alias={alias} />
}
