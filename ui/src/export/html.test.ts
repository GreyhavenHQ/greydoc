import { describe, expect, it } from 'vitest'
import { standaloneHTML } from '@/export/html'
import { renderMarkdown } from '@/render/markdown'

const noFetch = async () => new Response('x')

const articleOf = (md: string) => {
  const article = document.createElement('article')
  article.innerHTML = renderMarkdown(md).html
  return article
}

describe('standaloneHTML', () => {
  it('drops the source line anchors', async () => {
    const { html } = await standaloneHTML('A', articleOf('# A\n\n| a |\n|---|\n| 1 |\n\n> quote'), 'normal', noFetch)
    expect(html).toContain('<td>1</td>')
    expect(html).not.toContain('data-line')
  })

  it('uses a 728px text column, or 1200px for a wide document', async () => {
    const article = document.createElement('article')
    expect((await standaloneHTML('A', article, 'normal', noFetch)).html).toContain('main{max-width:728px;')
    expect((await standaloneHTML('A', article, 'wide', noFetch)).html).toContain('main{max-width:1200px;')
  })

  it('embeds the resized copy of an upload and counts the images it cannot fetch', async () => {
    const seen: string[] = []
    const fetcher = async (u: RequestInfo | URL) => {
      seen.push(String(u))
      if (String(u).startsWith('https://elsewhere')) throw new TypeError('cors')
      return new Response('png', { headers: { 'content-type': 'image/png' } })
    }
    const article = articleOf('![a](/uploads/0123456789abcdef0123456789abcdef.png)\n\n![b](https://elsewhere.test/b.png)\n')
    const { html, missed } = await standaloneHTML('A', article, 'normal', fetcher)
    expect(seen).toContain('/uploads/0123456789abcdef0123456789abcdef.png?w=1600')
    expect(html).toContain('src="data:image/png;base64,cG5n"')
    expect(html).toContain('src="https://elsewhere.test/b.png"')
    expect(html).not.toContain('loading="lazy"')
    expect(missed).toBe(1)
  })

  it('embeds the Aspekta font and has no script', async () => {
    const article = articleOf('Text\n')
    article.appendChild(document.createElement('script'))
    const { html } = await standaloneHTML('A', article, 'normal', noFetch)
    expect(html.match(/font-family:'Aspekta'[^}]*url\(data:font\/woff2;base64,/g)).toHaveLength(4)
    expect(html).not.toContain('local("none")')
    expect(html).not.toContain('<script')
  })
})

describe('standaloneHTML for print', () => {
  it('adds the page rule of the paper and drops the screen margins', async () => {
    const { html } = await standaloneHTML('A', articleOf('Text\n'), 'normal', noFetch, 'letter')
    expect(html).toContain('@page{size:letter')
    expect(html).toContain('@media print{main{max-width:none;padding:0}')
    expect((await standaloneHTML('A', articleOf('Text\n'), 'normal', noFetch)).html).not.toContain('@page')
  })
})
