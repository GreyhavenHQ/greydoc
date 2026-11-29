import type { Paper } from '@/export/paper'

// pageRule is the @page rule of a paper size, with margins close to the Word export.
export function pageRule(paper: Paper): string {
  return `@page{size:${paper === 'a4' ? 'A4' : 'letter'};margin:20mm 18mm}`
}

// printWhenReady opens the print dialog once the images and the fonts of root are ready.
export async function printWhenReady(root: HTMLElement, print: () => void = () => window.print()) {
  await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => {})))
  await root.ownerDocument.fonts?.ready
  print()
}

// printHTML prints a page from a hidden frame, so the current page stays as it is.
export async function printHTML(html: string): Promise<void> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.dataset.testid = 'print-frame'
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0'
  const loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }))
  frame.srcdoc = html
  document.body.appendChild(frame)
  await loaded
  const win = frame.contentWindow!
  const remove = () => setTimeout(() => frame.remove(), 1000)
  win.addEventListener('afterprint', remove, { once: true })
  await printWhenReady(win.document.body, () => win.print())
}
