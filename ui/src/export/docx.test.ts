import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { toDocx } from '@/export/docx'
import { renderMarkdown } from '@/render/markdown'

const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

const sample = `# Title

Some **bold**, *italic*, ~~gone~~, \`code\`, ==mark==, H~2~O, x^2^ and a [link](https://example.com/a).

Energy $E=mc^2$ and a note[^1].

$$
\\frac{a}{b}
$$

- one
  - nested
- two

3. three
4. four

- [x] done
- [ ] todo

> A quote.

> [!NOTE]
> Be careful.

| L | R |
|:--|--:|
| 1 | 2 |

\`\`\`js
const a = 1
const b = 2
\`\`\`

![pic](/uploads/0123456789abcdef0123456789abcdef.png)

Term
: Definition

:::spoiler More
Hidden text
:::

---

[^1]: The note text.
`

async function parts(md: string, paper: 'a4' | 'letter' = 'a4', extra?: (a: HTMLElement) => void) {
  const article = document.createElement('article')
  article.innerHTML = renderMarkdown(md).html
  extra?.(article)
  const seen: string[] = []
  const { blob, missed } = await toDocx('Title', article, {
    paper,
    fetcher: async (u) => {
      seen.push(String(u))
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    },
    raster: async () => ({ data: png, width: 300, height: 100 }),
  })
  const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  const text = (name: string) => (zip[name] ? strFromU8(zip[name]) : '')
  return { zip, text, seen, missed }
}

describe('toDocx', () => {
  it('maps the document to Word structures', async () => {
    const { zip, text, seen, missed } = await parts(sample)
    const doc = text('word/document.xml')
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>')
    expect(doc).toContain('<w:b/>')
    expect(doc).toContain('<w:i/>')
    expect(doc).toContain('<w:strike/>')
    expect(doc).toContain('<w:highlight w:val="yellow"/>')
    expect(doc).toContain('<w:vertAlign w:val="subscript"/>')
    expect(doc).toContain('<w:vertAlign w:val="superscript"/>')
    expect(doc).toContain('<w:hyperlink')
    expect(text('word/_rels/document.xml.rels')).toContain('https://example.com/a')
    expect(doc).toContain('<m:oMath>')
    expect(doc).toContain('<m:f>')
    expect(doc).toContain('<w:footnoteReference w:id="1"/>')
    expect(text('word/footnotes.xml')).toContain('The note text.')
    expect(doc).not.toContain('↩')
    expect(doc).toContain('<w:numPr>')
    expect(doc).toMatch(/<w:ilvl w:val="1"\/>/)
    expect(text('word/numbering.xml')).toContain('<w:start w:val="3"/>')
    expect(doc).toContain('☒')
    expect(doc).toContain('☐')
    expect(doc).toContain('A quote.')
    expect(doc).toContain('w:left w:val="single"')
    expect(doc).toContain('<w:tbl>')
    expect(doc).toContain('<w:tblHeader/>')
    expect(doc).toContain('<w:jc w:val="right"/>')
    expect(doc).toContain('const a = 1')
    expect(doc).toContain('const b = 2')
    expect(doc).toContain('Consolas')
    expect(doc).toContain('Hidden text')
    expect(doc).toContain('Definition')
    expect(seen).toContain('/uploads/0123456789abcdef0123456789abcdef.png?w=1600')
    expect(Object.keys(zip).filter((k) => k.startsWith('word/media/'))).toHaveLength(1)
    expect(missed).toBe(0)
  })

  it('writes a diagram as a picture', async () => {
    const { zip } = await parts('# D\n\n```mermaid\ngraph LR\nA-->B\n```\n', 'a4', (a) => {
      a.querySelector('.mermaid-block')!.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"></svg>'
    })
    expect(Object.keys(zip).filter((k) => k.startsWith('word/media/'))).toHaveLength(1)
  })

  it('sets the page size of the paper', async () => {
    expect((await parts('A')).text('word/document.xml')).toContain('<w:pgSz w:w="11906" w:h="16838"')
    expect((await parts('A', 'letter')).text('word/document.xml')).toContain('<w:pgSz w:w="12240" w:h="15840"')
  })
})
