// arrows maps typed ASCII sequences to the character they show as, longest first.
export const arrows: [string, string][] = [
  ['<->', '↔'],
  ['<=>', '⇔'],
  ['-->', '⟶'],
  ['<--', '⟵'],
  ['==>', '⟹'],
  ['<==', '⟸'],
  ['|->', '↦'],
  ['->', '→'],
  ['<-', '←'],
  ['=>', '⇒'],
  ['>=', '≥'],
  ['<=', '≤'],
  ['!=', '≠'],
  ['+-', '±'],
  ['...', '…'],
]

const glyphs = new Map(arrows)
const escape = (s: string) => s.replace(/[|+.]/g, '\\$&')
const signs = '[-=<>!|+.]'

// arrowPattern matches a sequence that no other sign touches.
export const arrowPattern = new RegExp(`(?<!${signs})(?:${arrows.map(([a]) => escape(a)).join('|')})(?!${signs})`, 'g')

export const arrowGlyph = (s: string) => glyphs.get(s) ?? s

// replaceArrows converts the sequences in text. before is the character that precedes text, if any.
export function replaceArrows(text: string, before = ''): string {
  return (before + text).replace(arrowPattern, (m, at: number) => (at < before.length ? m : arrowGlyph(m))).slice(before.length)
}
