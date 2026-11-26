import { describe, expect, it } from 'vitest'
import { inlineURLs, toDataURI, woff2Only } from '@/export/inline'

const fetchOK = (body: string, type = 'image/png') => async () => new Response(body, { headers: { 'content-type': type } })

describe('toDataURI', () => {
  it('encodes the body with its content type', async () => {
    expect(await toDataURI('/x.png', fetchOK('abc'))).toBe('data:image/png;base64,YWJj')
  })

  it('returns null when the fetch fails or the status is not ok', async () => {
    expect(await toDataURI('/x.png', async () => Promise.reject(new TypeError('cors')))).toBeNull()
    expect(await toDataURI('/x.png', async () => new Response('', { status: 404 }))).toBeNull()
  })
})

describe('woff2Only', () => {
  it('keeps only the woff2 source of each font face', () => {
    const css = '@font-face{font-family:KaTeX_Main;src:url(/assets/M.woff2) format("woff2"),url(/assets/M.woff) format("woff"),url(/assets/M.ttf) format("truetype")}'
    expect(woff2Only(css)).toBe('@font-face{font-family:KaTeX_Main;src:url(/assets/M.woff2) format("woff2")}')
  })
})

describe('inlineURLs', () => {
  it('replaces each font url with a woff2 data URI and fetches it once', async () => {
    const seen: string[] = []
    const css = "a{src:url('/fonts/A.woff2')} b{src:url(/fonts/A.woff2)} c{src:url(data:font/woff2;base64,AA)}"
    const out = await inlineURLs(css, async (u) => {
      seen.push(String(u))
      return new Response('abc')
    })
    expect(out).toBe('a{src:url(data:font/woff2;base64,YWJj)} b{src:url(data:font/woff2;base64,YWJj)} c{src:url(data:font/woff2;base64,AA)}')
    expect(seen).toEqual(['/fonts/A.woff2'])
  })
})
