import { describe, expect, it } from 'vitest'
import { arrows, replaceArrows } from '@/render/arrows'

describe('replaceArrows', () => {
  it('replaces every sequence of the table', () => {
    for (const [typed, shown] of arrows) expect(replaceArrows(`a ${typed} b`)).toBe(`a ${shown} b`)
  })
  it('lists the sequences with their characters', () => {
    expect(Object.fromEntries(arrows)).toEqual({
      '<->': '↔',
      '<=>': '⇔',
      '-->': '⟶',
      '<--': '⟵',
      '==>': '⟹',
      '<==': '⟸',
      '|->': '↦',
      '->': '→',
      '<-': '←',
      '=>': '⇒',
      '>=': '≥',
      '<=': '≤',
      '!=': '≠',
      '+-': '±',
      '...': '…',
    })
  })
  it('keeps a sequence that touches another sign', () => {
    for (const s of ['--->', '<-->', '!==', '===', '....', 'C++-style', '<<-', '->>']) expect(replaceArrows(s)).toBe(s)
  })
  it('replaces sequences next to letters and digits', () => {
    expect(replaceArrows('x<-1')).toBe('x←1')
    expect(replaceArrows('a->b=>c')).toBe('a→b⇒c')
    expect(replaceArrows('wait...')).toBe('wait…')
  })
  it('takes the longest sequence first', () => {
    expect(replaceArrows('a <=> b')).toBe('a ⇔ b')
    expect(replaceArrows('a <-> b')).toBe('a ↔ b')
  })
  it('treats the character before the text as a neighbor', () => {
    expect(replaceArrows('-> b', '-')).toBe('-> b')
    expect(replaceArrows('-> b', ' ')).toBe('→ b')
  })
})
