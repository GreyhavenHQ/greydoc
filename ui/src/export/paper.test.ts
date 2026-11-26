import { describe, expect, it } from 'vitest'
import { paperSize } from '@/export/paper'

describe('paperSize', () => {
  it('uses Letter for a US or Canada locale and A4 for others', () => {
    expect(paperSize(undefined, ['en-US'])).toBe('letter')
    expect(paperSize(undefined, ['fr-CA'])).toBe('letter')
    expect(paperSize(undefined, ['fr-FR'])).toBe('a4')
    expect(paperSize(undefined, ['en'])).toBe('a4')
    expect(paperSize(undefined, [])).toBe('a4')
  })

  it('prefers the account preference', () => {
    expect(paperSize('a4', ['en-US'])).toBe('a4')
    expect(paperSize('letter', ['fr-FR'])).toBe('letter')
  })
})
