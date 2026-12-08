import { describe, expect, it } from 'vitest'
import { countChars, countWords, statsLabel, textStats } from './textstats'

describe('countChars', () => {
  it('counts code points, so an emoji is one character', () => {
    expect(countChars('')).toBe(0)
    expect(countChars('abc')).toBe(3)
    expect(countChars('a😀b')).toBe(3)
    expect(countChars('é\n')).toBe(2)
  })
})

describe('countWords', () => {
  it('counts runs of letters and digits, not markup', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   \n\n')).toBe(0)
    expect(countWords('# Title\n\n- **one** item, 2 items')).toBe(5)
  })

  it('keeps apostrophes and hyphens inside a word', () => {
    expect(countWords("don't stop a well-known song")).toBe(5)
    expect(countWords('it’s fine - really')).toBe(3)
  })

  it('counts letters with accents and other scripts', () => {
    expect(countWords('café naïve Привет мир 안녕 하세요')).toBe(6)
  })

  it('counts each character of Chinese and Japanese as a word', () => {
    expect(countWords('你好世界')).toBe(4)
    expect(countWords('hello 世界')).toBe(3)
    expect(countWords('ひらがな')).toBe(4)
  })
})

describe('statsLabel', () => {
  it('uses the singular for one', () => {
    expect(statsLabel(textStats('a'))).toBe('1 character · 1 word')
    expect(statsLabel(textStats(''))).toBe('0 characters · 0 words')
  })

  it('groups the digits of large numbers', () => {
    expect(statsLabel({ chars: 12345, words: 2100 })).toBe(`${(12345).toLocaleString()} characters · ${(2100).toLocaleString()} words`)
  })
})
