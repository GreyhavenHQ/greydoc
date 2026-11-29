export type Fetcher = (url: string) => Promise<Response>

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

// toDataURI fetches a URL into a data URI. It returns null if the fetch fails, for example without CORS.
export async function toDataURI(url: string, fetcher: Fetcher = fetch, type?: string): Promise<string | null> {
  try {
    const resp = await fetcher(url)
    if (!resp.ok) return null
    const mime = type ?? resp.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream'
    return `data:${mime};base64,` + base64(new Uint8Array(await resp.arrayBuffer()))
  } catch {
    return null
  }
}

// woff2Only drops the woff and truetype sources of each font face. Every browser reads woff2.
export function woff2Only(css: string): string {
  return css.replace(/src:([^;}]*)/g, (all, list: string) => {
    const w = list.match(/url\([^)]*\)\s*format\(["']woff2["']\)/)
    return w ? 'src:' + w[0] : all
  })
}

// inlineURLs replaces each font url() of a stylesheet with a woff2 data URI. A URL that fails stays.
export async function inlineURLs(css: string, fetcher: Fetcher = fetch): Promise<string> {
  const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
  const urls = [...new Set([...css.matchAll(re)].map((m) => m[2]).filter((u) => !u.startsWith('data:')))]
  const data = new Map(await Promise.all(urls.map(async (u) => [u, await toDataURI(u, fetcher, 'font/woff2')] as const)))
  return css.replace(re, (all, _q, u: string) => {
    const d = data.get(u)
    return d ? `url(${d})` : all
  })
}
