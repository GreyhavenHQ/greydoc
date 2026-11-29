import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ParagraphChild,
} from 'docx'
import { formula, monoFont, texOf } from '@/export/math'
import type { Fetcher } from '@/export/inline'
import type { Paper } from '@/export/paper'

export interface Picture {
  data: Uint8Array
  width: number
  height: number
}

export interface DocxOptions {
  paper: Paper
  fetcher?: Fetcher
  // raster turns an SVG element or an image in a format Word does not read into a PNG.
  raster?: (src: SVGSVGElement | Blob) => Promise<Picture | null>
}

const pages: Record<Paper, { width: number; height: number }> = {
  a4: { width: 11906, height: 16838 },
  letter: { width: 12240, height: 15840 },
}
const margin = 1440
const twipsPerPx = 15
const codeFill = 'F0F0EC'
const quoteColor = 'C4C4BD'

type Kind = 'png' | 'jpg' | 'gif' | 'bmp'
type Image = Picture & { type: Kind }

interface Inline {
  bold?: boolean
  italics?: boolean
  strike?: boolean
  code?: boolean
  highlight?: boolean
  underline?: boolean
  superScript?: boolean
  subScript?: boolean
  link?: boolean
}

interface Block {
  indent: number
  quote: boolean
  list?: { reference: string; level: number; instance: number }
}

type Out = Paragraph | Table

const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6]
const blockTags = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR', 'DIV', 'SECTION', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD', 'FIGURE', 'ARTICLE'])
const kinds: Record<string, Kind> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp' }

// imageSize reads the pixel size from the header of a PNG, GIF or JPEG file.
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { width: v.getUint32(16), height: v.getUint32(20) }
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49) return { width: v.getUint16(6, true), height: v.getUint16(8, true) }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]
      const len = v.getUint16(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) }
      i += 2 + len
    }
  }
  return null
}

// canvasRaster draws an SVG element or an image on a canvas at twice its size and returns a PNG.
export async function canvasRaster(src: SVGSVGElement | Blob): Promise<Picture | null> {
  let url: string
  let width: number
  let height: number
  if (src instanceof Blob) {
    url = URL.createObjectURL(src)
    width = height = 0
  } else {
    const box = src.viewBox.baseVal
    const rect = src.getBoundingClientRect()
    width = Math.round(rect.width || box?.width || 600)
    height = Math.round(rect.height || box?.height || 400)
    const clone = src.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(width))
    clone.setAttribute('height', String(height))
    clone.style.maxWidth = ''
    url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone))
  }
  try {
    const img = new window.Image()
    img.src = url
    await img.decode()
    width ||= img.naturalWidth
    height ||= img.naturalHeight
    const canvas = document.createElement('canvas')
    canvas.width = width * 2
    canvas.height = height * 2
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
    if (!blob) return null
    return { data: new Uint8Array(await blob.arrayBuffer()), width, height }
  } catch {
    return null
  } finally {
    if (src instanceof Blob) URL.revokeObjectURL(url)
  }
}

class Converter {
  images = new Map<Element, Image>()
  footnotes = new Map<string, number>()
  notes: Record<number, { children: Paragraph[] }> = {}
  numbering = new Map<string, number>()
  instances = 0
  textWidth: number

  constructor(paper: Paper) {
    this.textWidth = (pages[paper].width - 2 * margin) / twipsPerPx
  }

  run(text: string, s: Inline): TextRun {
    return new TextRun({
      text,
      bold: s.bold,
      italics: s.italics,
      strike: s.strike,
      highlight: s.highlight ? 'yellow' : undefined,
      underline: s.underline ? {} : undefined,
      superScript: s.superScript,
      subScript: s.subScript,
      style: s.link ? 'Hyperlink' : undefined,
      font: s.code ? monoFont : undefined,
      shading: s.code ? { type: ShadingType.CLEAR, color: 'auto', fill: codeFill } : undefined,
    })
  }

  picture(el: Element): ImageRun | null {
    const img = this.images.get(el)
    if (!img) return null
    let { width, height } = img
    const css = el instanceof HTMLElement ? parseFloat(el.style.width) : NaN
    if (css > 0 && el instanceof HTMLElement && el.style.width.endsWith('px')) {
      height = (height * css) / width
      width = css
    }
    if (width > this.textWidth) {
      height = (height * this.textWidth) / width
      width = this.textWidth
    }
    return new ImageRun({ type: img.type, data: img.data, transformation: { width: Math.round(width), height: Math.round(height) } })
  }

  inlines(node: Node, s: Inline): ParagraphChild[] {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ')
      return text ? [this.run(text, s)] : []
    }
    if (!(node instanceof Element)) return []
    const el = node
    if (el.classList.contains('katex')) return [formula(texOf(el)) as ParagraphChild]
    if (el.classList.contains('alert-title')) return [...[...el.childNodes].flatMap((c) => this.inlines(c, { ...s, bold: true })), new TextRun({ break: 1 })]
    if (el.classList.contains('header-anchor') || el.classList.contains('footnote-backref')) return []
    if (el.matches('sup.footnote-ref')) {
      const id = this.footnotes.get(el.querySelector('a')?.getAttribute('href')?.slice(1) ?? '')
      return id ? [new FootnoteReferenceRun(id)] : []
    }
    const kids = (t: Inline) => [...el.childNodes].flatMap((c) => this.inlines(c, t))
    switch (el.tagName) {
      case 'STRONG':
      case 'B':
        return kids({ ...s, bold: true })
      case 'EM':
      case 'I':
        return kids({ ...s, italics: true })
      case 'DEL':
      case 'S':
        return kids({ ...s, strike: true })
      case 'MARK':
        return kids({ ...s, highlight: true })
      case 'INS':
      case 'U':
        return kids({ ...s, underline: true })
      case 'SUB':
        return kids({ ...s, subScript: true })
      case 'SUP':
        return kids({ ...s, superScript: true })
      case 'CODE':
      case 'KBD':
        return kids({ ...s, code: true })
      case 'BR':
        return [new TextRun({ break: 1 })]
      case 'IMG': {
        const pic = this.picture(el)
        return pic ? [pic] : [this.run(el.getAttribute('alt') || el.getAttribute('src') || '', s)]
      }
      case 'INPUT':
        return el.getAttribute('type') === 'checkbox' ? [this.run(el.hasAttribute('checked') ? '☒' : '☐', s)] : []
      case 'A': {
        const href = el.getAttribute('href') ?? ''
        if (!href || href.startsWith('#')) return kids(s)
        return [new ExternalHyperlink({ link: new URL(href, location.href).href, children: kids({ ...s, link: true }) as TextRun[] })]
      }
      default:
        return kids(s)
    }
  }

  para(children: ParagraphChild[], b: Block, extra: Partial<IParagraphOptions> = {}): Paragraph {
    return new Paragraph({
      children,
      numbering: b.list,
      indent: b.indent && !b.list ? { left: b.indent } : undefined,
      border: b.quote ? { left: { style: BorderStyle.SINGLE, size: 18, color: quoteColor, space: 10 } } : undefined,
      ...extra,
    })
  }

  blocks(parent: Node, b: Block): Out[] {
    const out: Out[] = []
    let pending: Node[] = []
    const flush = () => {
      const runs = pending.flatMap((n) => this.inlines(n, {}))
      const blank = pending.every((n) => n.nodeType === Node.TEXT_NODE && !n.textContent?.trim())
      if (!blank && runs.length) out.push(this.para(runs, b))
      pending = []
    }
    for (const child of parent.childNodes) {
      if (child instanceof Element && blockTags.has(child.tagName)) {
        flush()
        out.push(...this.block(child, b))
      } else pending.push(child)
      if (out.length && b.list) b = { ...b, list: undefined }
    }
    flush()
    return out
  }

  list(el: Element, b: Block, level: number): Out[] {
    const ordered = el.tagName === 'OL'
    const start = Number(el.getAttribute('start') ?? 1) || 1
    const reference = ordered ? 'numbers-' + start : 'bullets'
    if (ordered) this.numbering.set(reference, start)
    const instance = ++this.instances
    const out: Out[] = []
    for (const li of el.children) {
      if (li.tagName !== 'LI') continue
      const indent = 720 * (level + 1)
      if (li.classList.contains('task-list-item')) {
        out.push(...this.item(li, { ...b, indent }, level))
        continue
      }
      out.push(...this.item(li, { ...b, indent, list: { reference, level, instance } }, level))
    }
    return out
  }

  item(li: Element, b: Block, level: number): Out[] {
    const out: Out[] = []
    let first = true
    let pending: Node[] = []
    const flush = () => {
      const runs = pending.flatMap((n) => this.inlines(n, {}))
      if (runs.length && pending.some((n) => n.textContent?.trim() || n instanceof HTMLImageElement)) {
        out.push(this.para(runs, first ? b : { ...b, list: undefined }))
        first = false
      }
      pending = []
    }
    for (const child of li.childNodes) {
      if (child instanceof Element && (child.tagName === 'UL' || child.tagName === 'OL')) {
        flush()
        out.push(...this.list(child, { ...b, list: undefined }, level + 1))
      } else if (child instanceof Element && blockTags.has(child.tagName)) {
        flush()
        const inner = this.blocks(child, first ? b : { ...b, list: undefined })
        if (inner.length) first = false
        out.push(...inner)
      } else pending.push(child)
    }
    flush()
    return out
  }

  table(el: HTMLTableElement, b: Block): Table {
    const rows = [...el.rows].map((tr) => {
      const header = tr.parentElement?.tagName === 'THEAD'
      return new TableRow({
        tableHeader: header,
        children: [...tr.cells].map((cell) => {
          const align = (cell as HTMLElement).style.textAlign
          const alignment = align === 'center' ? AlignmentType.CENTER : align === 'right' ? AlignmentType.RIGHT : undefined
          const style: Inline = cell.tagName === 'TH' ? { bold: true } : {}
          const runs = [...cell.childNodes].flatMap((n) => this.inlines(n, style))
          return new TableCell({
            columnSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
            shading: header ? { type: ShadingType.CLEAR, color: 'auto', fill: codeFill } : undefined,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            children: [new Paragraph({ children: runs, alignment })],
          })
        }),
      })
    })
    return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, indent: b.indent ? { size: b.indent, type: WidthType.DXA } : undefined })
  }

  code(el: Element, b: Block): Paragraph[] {
    const lines = (el.textContent ?? '').replace(/\n$/, '').split('\n')
    return lines.map((line, i) =>
      this.para([new TextRun({ text: line || ' ', font: monoFont, size: 19 })], b, {
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: codeFill },
        spacing: { before: i === 0 ? 120 : 0, after: i === lines.length - 1 ? 120 : 0, line: 260 },
      }),
    )
  }

  block(el: Element, b: Block): Out[] {
    const tag = el.tagName
    if (/^H[1-6]$/.test(tag)) {
      return [this.para(this.inlines(el, {}), { ...b, list: undefined }, { heading: headings[Number(tag[1]) - 1], keepNext: true })]
    }
    if (el.classList.contains('footnotes') || el.classList.contains('footnotes-sep')) return []
    if (el.classList.contains('katex-block')) {
      const k = el.querySelector('.katex')
      return k ? [this.para([formula(texOf(k)) as ParagraphChild], b, { alignment: AlignmentType.CENTER })] : []
    }
    if (el.classList.contains('mermaid-block')) {
      const svg = el.querySelector('svg')
      const pic = svg && this.picture(svg)
      if (pic) return [this.para([pic], b, { alignment: AlignmentType.CENTER })]
      return this.code(el.querySelector('.mermaid-source') ?? el, b)
    }
    switch (tag) {
      case 'UL':
      case 'OL':
        return this.list(el, b, b.list ? b.list.level + 1 : 0)
      case 'PRE':
        return this.code(el, b)
      case 'TABLE':
        return [this.table(el as HTMLTableElement, b), new Paragraph({})]
      case 'HR':
        return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: quoteColor, space: 1 } } })]
      case 'BLOCKQUOTE':
        return this.blocks(el, { ...b, quote: true, indent: b.indent + 240 })
      case 'DIV':
        if (el.classList.contains('alert')) return this.blocks(el, { ...b, quote: true, indent: b.indent + 240 })
        return this.blocks(el, b)
      case 'SUMMARY':
      case 'DT':
        return [this.para(this.inlines(el, { bold: true }), b)]
      case 'DD':
        return this.blocks(el, { ...b, indent: b.indent + 720 })
      default:
        return this.blocks(el, b)
    }
  }

  numberingConfig() {
    const bullets = ['•', '◦', '▪']
    const levels = (format: (typeof LevelFormat)[keyof typeof LevelFormat], text: (i: number) => string, start = 1) =>
      Array.from({ length: 9 }, (_, i) => ({
        level: i,
        format,
        text: text(i),
        start,
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } },
      }))
    return [
      { reference: 'bullets', levels: levels(LevelFormat.BULLET, (i) => bullets[i % 3]) },
      ...[...this.numbering].map(([reference, start]) => ({ reference, levels: levels(LevelFormat.DECIMAL, (i) => `%${i + 1}.`, start) })),
    ]
  }
}

async function loadImages(c: Converter, article: HTMLElement, opts: DocxOptions): Promise<number> {
  const fetcher = opts.fetcher ?? fetch
  const raster = opts.raster ?? canvasRaster
  let missed = 0
  const jobs = [...article.querySelectorAll('img')].map(async (img) => {
    const src = img.getAttribute('src')
    if (!src) return
    try {
      const resp = await fetcher(src)
      if (!resp.ok) throw new Error(String(resp.status))
      const blob = await resp.blob()
      const type = kinds[(resp.headers.get('content-type') ?? blob.type).split(';')[0]]
      const data = new Uint8Array(await blob.arrayBuffer())
      const size = type && type !== 'bmp' ? imageSize(data) : null
      if (type && size) {
        c.images.set(img, { type, data, ...size })
        return
      }
      const pic = await raster(blob)
      if (!pic) throw new Error('unsupported image')
      c.images.set(img, { type: 'png', ...pic })
    } catch {
      missed++
    }
  })
  for (const svg of article.querySelectorAll('.mermaid-block svg')) {
    jobs.push(
      raster(svg as SVGSVGElement).then((pic) => {
        if (pic) c.images.set(svg, { type: 'png', ...pic })
        else missed++
      }),
    )
  }
  await Promise.all(jobs)
  return missed
}

// toDocx writes a rendered article as a Word file. missed counts the images and diagrams it could not include.
export async function toDocx(title: string, article: HTMLElement, opts: DocxOptions): Promise<{ blob: Blob; missed: number }> {
  const c = new Converter(opts.paper)
  const missed = await loadImages(c, article, opts)
  const top: Block = { indent: 0, quote: false }
  article.querySelectorAll('section.footnotes li.footnote-item').forEach((li, i) => {
    c.footnotes.set(li.id, i + 1)
  })
  article.querySelectorAll('section.footnotes li.footnote-item').forEach((li, i) => {
    c.notes[i + 1] = { children: c.blocks(li, top).filter((p): p is Paragraph => p instanceof Paragraph) }
  })
  const body = c.blocks(article, top)
  const doc = new Document({
    title,
    creator: 'greydoc',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: { config: c.numberingConfig() },
    footnotes: c.notes,
    sections: [
      {
        properties: { page: { size: pages[opts.paper], margin: { top: margin, bottom: margin, left: margin, right: margin } } },
        children: body,
      },
    ],
  })
  return { blob: await Packer.toBlob(doc), missed }
}
