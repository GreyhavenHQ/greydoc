import { describe, expect, it } from 'vitest'
import { blocksOf, similarity, structureDiff, summaryText } from '@/lib/structdiff'

const doc = (...parts: string[]) => parts.join('\n\n') + '\n'

const changes = (older: string, newer: string) =>
  structureDiff(older, newer)
    .ops.filter((o) => o.kind !== 'same')
    .map((o) => `${o.kind}:${o.block.kind}:${o.block.kind === 'heading' ? o.block.title : o.block.text.split('\n')[0]}`)

describe('blocksOf', () => {
  it('splits a note into blocks with their section path', () => {
    const blocks = blocksOf('---\ntags: [a]\n---\n# Plan\n\nIntro.\n\n## Risks\n\n- one\n- two\n\n```js\nx()\n```\n\n# Next\n\n| a |\n|---|\n| 1 |\n')
    expect(blocks.map((b) => b.kind)).toEqual(['frontmatter', 'heading', 'paragraph', 'heading', 'list', 'code', 'heading', 'table'])
    expect(blocks[4].path).toEqual(['Plan', 'Risks'])
    expect(blocks[3]).toMatchObject({ title: 'Risks', level: 2, path: ['Plan'] })
    expect(blocks[7].path).toEqual(['Next'])
  })
  it('keeps a box as one block', () => {
    expect(blocksOf(':::info\nRead **this**.\n:::\n').map((b) => b.kind)).toEqual(['box'])
  })
})

describe('structureDiff', () => {
  const base = doc('# Plan', 'We ship in May with three people.', '## Risks', 'Hiring is slow.', '## Budget', 'Ten thousand.')

  it('finds no changes in the same text', () => {
    const r = structureDiff(base, base)
    expect(r.ops.every((o) => o.kind === 'same')).toBe(true)
    expect(summaryText(r.summary)).toBe('No changes')
  })

  it('marks an edited paragraph as changed, with a word diff', () => {
    const r = structureDiff(base, base.replace('three people', 'four people'))
    const op = r.ops.find((o) => o.kind === 'changed')!
    expect(op.block.path).toEqual(['Plan'])
    expect(op.parts?.filter((p) => p.removed).map((p) => p.value)).toEqual(['three'])
    expect(op.parts?.filter((p) => p.added).map((p) => p.value)).toEqual(['four'])
    expect(summaryText(r.summary)).toBe('1 block changed')
  })

  it('treats a rewrite with other words as removed and added', () => {
    expect(changes(base, base.replace('Hiring is slow.', 'The vendor may not deliver the parts on time.'))).toEqual([
      'removed:paragraph:Hiring is slow.',
      'added:paragraph:The vendor may not deliver the parts on time.',
    ])
  })

  it('finds an added and a removed section', () => {
    const newer = doc('# Plan', 'We ship in May with three people.', '## Risks', 'Hiring is slow.', '## Timeline', 'Week one: design.')
    const r = structureDiff(base, newer)
    expect(changes(base, newer)).toEqual(['removed:heading:Budget', 'removed:paragraph:Ten thousand.', 'added:heading:Timeline', 'added:paragraph:Week one: design.'])
    expect(summaryText(r.summary)).toBe('1 section added · 1 section removed · 1 block added · 1 block removed')
  })

  it('finds a renamed section', () => {
    const r = structureDiff(base, base.replace('## Budget', '## Budget and costs'))
    expect(r.ops.find((o) => o.kind === 'changed')).toMatchObject({ old: { title: 'Budget' }, block: { title: 'Budget and costs' } })
    expect(r.summary.sectionsRenamed).toBe(1)
  })

  it('finds a moved section', () => {
    const newer = doc('# Plan', 'We ship in May with three people.', '## Budget', 'Ten thousand.', '## Risks', 'Hiring is slow.')
    const r = structureDiff(base, newer)
    const moved = r.ops.filter((o) => o.kind === 'moved')
    expect(moved.length).toBe(2)
    expect(r.ops.some((o) => o.kind === 'added' || o.kind === 'removed')).toBe(false)
    expect(r.summary.sectionsMoved).toBe(1)
    // The paragraph moved with its section, so it stays under the same heading.
    const para = moved.find((o) => o.block.kind === 'paragraph')!
    expect(para.old?.path).toEqual(para.block.path)
  })

  it('finds a section that was renamed and moved', () => {
    const newer = doc('# Plan', 'We ship in May with three people.', '## Budget and costs', 'Ten thousand.', '## Risks', 'Hiring is slow.')
    const r = structureDiff(base, newer)
    const renamed = r.ops.find((o) => o.block.kind === 'heading' && o.kind === 'changed')
    expect(renamed).toMatchObject({ moved: true, old: { title: 'Budget' }, block: { title: 'Budget and costs' } })
    expect(r.ops.some((o) => o.kind === 'added' || o.kind === 'removed')).toBe(false)
  })

  it('does not pair unrelated blocks in different places', () => {
    const newer = doc('# Plan', 'A new opening line about something else.', 'We ship in May with three people.', '## Risks', '## Budget', 'Ten thousand.')
    expect(changes(base, newer)).toEqual(['added:paragraph:A new opening line about something else.', 'removed:paragraph:Hiring is slow.'])
  })

  it('compares front matter as its own block', () => {
    expect(changes('---\ntags: [a]\n---\nText.\n', '---\ntags: [a, b]\n---\nText.\n')).toEqual(['changed:frontmatter:---'])
  })
})

describe('similarity', () => {
  it('is 1 for the same words and 0 for none in common', () => {
    expect(similarity('a b c', 'c b a')).toBe(1)
    expect(similarity('alpha', 'beta')).toBe(0)
  })
})
