import { describe, expect, it } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'
import { strFromU8, unzipSync } from 'fflate'
import { formula, texOf } from '@/export/math'
import { renderMarkdown } from '@/render/markdown'

async function mathXML(md: string): Promise<string> {
  const box = document.createElement('div')
  box.innerHTML = renderMarkdown(md).html
  const tex = texOf(box.querySelector('.katex')!)
  const doc = new Document({ sections: [{ children: [new Paragraph({ children: [formula(tex)] })] }] })
  const zip = unzipSync(new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer()))
  return strFromU8(zip['word/document.xml'])
}

describe('formula', () => {
  it('reads the TeX source of a KaTeX formula', () => {
    const box = document.createElement('div')
    box.innerHTML = renderMarkdown('$x^2_i$').html
    expect(texOf(box.querySelector('.katex')!)).toBe('x^2_i')
  })

  it.each([
    ['$\\frac{a}{b}$', '<m:f>'],
    ['$x^2_i$', '<m:sSubSup>'],
    ['$\\sqrt{x}$', '<m:rad>'],
    ['$\\sum_{i=0}^n i$', '<m:chr m:val="∑"/>'],
    ['$\\int_0^1 f$', '<m:chr m:val="∫"/>'],
    ['$\\left(a\\right)$', '<m:d>'],
    ['$\\begin{matrix}a&b\\end{matrix}$', '<m:m>'],
  ])('writes %s as a Word equation', async (md, tag) => {
    const xml = await mathXML(md)
    expect(xml).toContain('<m:oMath>')
    expect(xml).toContain(tag)
  })

  it('writes the TeX source as text when the converter does not know a command', async () => {
    const xml = await mathXML('$\\colorbox{red}{x}$')
    expect(xml).not.toContain('<m:oMath>')
    expect(xml).toContain('\\colorbox{red}{x}')
  })
})
