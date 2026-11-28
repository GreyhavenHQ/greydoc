import markdownCss from '@/render/markdown.css?inline'
import katexCss from 'katex/dist/katex.min.css?inline'
import { docWidthPx, type DocWidth } from '@/lib/meta'
import { inlineURLs, toDataURI, woff2Only, type Fetcher } from '@/export/inline'
import type { Paper } from '@/export/paper'
import { pageRule } from '@/export/print'

// Light Greyhaven tokens, so an exported file looks the same without the app stylesheet.
const tokens = `:root{--background:240 240 236;--foreground:22 22 20;--card:249 249 247;--muted:240 240 236;
--muted-foreground:87 87 83;--border:196 196 189;--primary:217 94 42;--destructive:180 50 50;--radius:0.375rem;
--font-sans:Aspekta,ui-sans-serif,system-ui,sans-serif;--font-mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}
body{margin:0;background:rgb(var(--background));color:rgb(var(--foreground));font-family:var(--font-sans)}
.mermaid-block svg{max-width:100%;height:auto}`

const aspekta = [400, 500, 600, 700]
  .map((w) => `@font-face{font-family:'Aspekta';font-style:normal;font-weight:${w};font-display:swap;src:url(/fonts/Aspekta-${w}.woff2) format("woff2")}`)
  .join('\n')

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

// exportClone copies the article without the editor anchors, the diagram toolbars and the scripts.
export function exportClone(article: HTMLElement): HTMLElement {
  const clone = article.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.mermaid-block').forEach((b) => {
    const svg = b.querySelector('svg')
    if (svg) b.replaceChildren(svg)
  })
  clone.querySelectorAll('[data-line], [data-line-end]').forEach((el) => {
    el.removeAttribute('data-line')
    el.removeAttribute('data-line-end')
  })
  clone.querySelectorAll('script').forEach((el) => el.remove())
  return clone
}

// standaloneHTML returns a page that works offline: no scripts, styles, fonts and images embedded.
// missed counts the images it could not fetch. They keep their link. paper adds the page size for print.
export async function standaloneHTML(
  title: string,
  article: HTMLElement,
  width: DocWidth = 'normal',
  fetcher: Fetcher = fetch,
  paper?: Paper,
): Promise<{ html: string; missed: number }> {
  const clone = exportClone(article)
  let missed = 0
  await Promise.all(
    [...clone.querySelectorAll('img')].map(async (img) => {
      img.removeAttribute('loading')
      const src = img.getAttribute('src')
      if (!src || src.startsWith('data:')) return
      const data = await toDataURI(src, fetcher)
      if (!data) {
        missed++
        return
      }
      img.setAttribute('src', data)
      img.removeAttribute('srcset')
    }),
  )
  const math = clone.querySelector('.katex') ? woff2Only(katexCss) : ''
  const fonts = await inlineURLs(aspekta + '\n' + math, fetcher)
  const print = paper ? pageRule(paper) + '\n@media print{main{max-width:none;padding:0}body{background:#fff}}\n' : ''
  const css = tokens + `\nmain{max-width:${docWidthPx[width]}px;margin:0 auto;padding:3rem 1.5rem}\n` + print + fonts + '\n' + markdownCss
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${css}</style></head>
<body><main><article class="markdown-body">${clone.innerHTML}</article></main></body></html>
`
  return { html, missed }
}

export function download(filename: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function fileName(title: string, ext: string) {
  const base = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
  return (base || 'document') + ext
}
