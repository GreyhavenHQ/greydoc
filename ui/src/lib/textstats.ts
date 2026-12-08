// Scripts written without spaces between words. Each of their characters counts as one word.
const noSpaces = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}'
const letter = `(?:(?![${noSpaces}])[\\p{L}\\p{N}\\p{M}_])`
// A word is one character of a script without spaces, or a run of letters and digits. An apostrophe
// or a hyphen between letters stays in the word: "don't" and "well-known" are one word each.
const wordPattern = new RegExp(`[${noSpaces}]|${letter}+(?:['’-]${letter}+)*`, 'gu')

// countChars counts Unicode code points, as the server does for the maximum document length.
export function countChars(text: string): number {
  let n = text.length
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    // The low half of a surrogate pair is the second unit of one code point.
    if (c >= 0xdc00 && c <= 0xdfff) n--
  }
  return n
}

// countWords counts the words of the Markdown source. Markup signs such as # and * are not words.
export function countWords(text: string): number {
  wordPattern.lastIndex = 0
  let n = 0
  while (wordPattern.exec(text)) n++
  return n
}

export interface TextStats {
  chars: number
  words: number
}

export function textStats(text: string): TextStats {
  return { chars: countChars(text), words: countWords(text) }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export function statsLabel(s: TextStats): string {
  return `${plural(s.chars, 'character', 'characters')} · ${plural(s.words, 'word', 'words')}`
}
