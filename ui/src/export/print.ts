import type { Paper } from '@/export/paper'

// pageRule is the @page rule of a paper size, with margins close to the Word export.
export function pageRule(paper: Paper): string {
  return `@page{size:${paper === 'a4' ? 'A4' : 'letter'};margin:20mm 18mm}`
}

// printWhenReady opens the print dialog once the images and the fonts of root are ready.
export async function printWhenReady(root: HTMLElement, print: () => void = () => window.print()) {
  await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => {})))
  await document.fonts?.ready
  print()
}
