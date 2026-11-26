export type Paper = 'a4' | 'letter'

const letterRegions = new Set(['US', 'CA'])

// paperSize returns the account preference, else Letter for a US or Canada locale, else A4.
export function paperSize(pref: Paper | undefined, locales: readonly string[] = navigator.languages): Paper {
  if (pref) return pref
  const region = locales[0]?.split('-')[1]?.toUpperCase()
  return region && letterRegions.has(region) ? 'letter' : 'a4'
}
