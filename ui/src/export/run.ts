import { download, fileName, standaloneHTML } from '@/export/html'
import type { Paper } from '@/export/paper'
import { printHTML } from '@/export/print'
import { docWidthPx, type DocWidth } from '@/lib/meta'
import { hydrateMermaid } from '@/render/mermaid'
import { renderMarkdown } from '@/render/markdown'

export type ExportKind = 'html' | 'docx' | 'pdf'

export const isExportKind = (k: string | null): k is ExportKind => k === 'html' || k === 'docx' || k === 'pdf'

const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// exportDocument renders the text out of sight in the light theme, then downloads or prints it.
// It returns a warning for the images that it could not include, or null.
export async function exportDocument(kind: ExportKind, doc: { text: string; title: string; width: DocWidth; paper: Paper }): Promise<string | null> {
  const box = document.createElement('article')
  box.className = 'markdown-body'
  box.style.cssText = `position:absolute;left:-10000px;top:0;width:${docWidthPx[doc.width]}px`
  document.body.appendChild(box)
  try {
    box.innerHTML = renderMarkdown(doc.text, { eagerImages: true }).html
    await hydrateMermaid(box, { interactive: false, mode: 'light' })
    if (kind === 'docx') {
      const { toDocx } = await import('@/export/docx')
      const { blob, missed } = await toDocx(doc.title, box, { paper: doc.paper })
      download(fileName(doc.title, '.docx'), blob, docxType)
      if (!missed) return null
      return missed === 1 ? 'The Word file does not have 1 image or diagram that it could not read.' : `The Word file does not have ${missed} images or diagrams that it could not read.`
    }
    const { html, missed } = await standaloneHTML(doc.title, box, doc.width, fetch, kind === 'pdf' ? doc.paper : undefined)
    if (kind === 'pdf') {
      await printHTML(html)
      return missed ? `The print does not have ${missed} ${missed === 1 ? 'image' : 'images'} from other sites.` : null
    }
    download(fileName(doc.title, '.html'), html, 'text/html')
    if (!missed) return null
    return missed === 1 ? 'The HTML file links 1 image that it could not embed. It shows only online.' : `The HTML file links ${missed} images that it could not embed. They show only online.`
  } finally {
    box.remove()
  }
}

const labels: Record<ExportKind, string> = { html: 'the HTML file', docx: 'the Word file', pdf: 'the print' }
export const preparing = (kind: ExportKind) => `Preparing ${labels[kind]}…`
