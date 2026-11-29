import { describe, expect, it, vi } from 'vitest'
import { pageRule, printWhenReady } from '@/export/print'

describe('pageRule', () => {
  it('sets the page size from the paper', () => {
    expect(pageRule('a4')).toContain('size:A4')
    expect(pageRule('letter')).toContain('size:letter')
  })
})

describe('printWhenReady', () => {
  it('prints after every image decodes', async () => {
    const root = document.createElement('div')
    const order: string[] = []
    let finish = () => {}
    for (let i = 0; i < 2; i++) {
      const img = document.createElement('img')
      img.decode = () => (i === 0 ? new Promise<void>((r) => (finish = () => (order.push('decoded'), r()))) : Promise.reject(new Error('broken')))
      root.appendChild(img)
    }
    const print = vi.fn(() => order.push('print'))
    const done = printWhenReady(root, print)
    await Promise.resolve()
    expect(print).not.toHaveBeenCalled()
    finish()
    await done
    expect(order).toEqual(['decoded', 'print'])
  })
})
