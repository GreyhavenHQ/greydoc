import { diffArrays, diffLines, diffWordsWithSpace, type ChangeObject } from 'diff'
import { splitFrontMatter } from '@/lib/meta'
import { topBlocks } from '@/render/markdown'

export type BlockKind = 'frontmatter' | 'heading' | 'paragraph' | 'list' | 'code' | 'table' | 'quote' | 'box' | 'math' | 'html' | 'rule' | 'other'

export interface Block {
  kind: BlockKind
  text: string
  // level and title are set for headings.
  level?: number
  title?: string
  // path is the titles of the headings the block is under. A heading is under its parents only.
  path: string[]
}

export type OpKind = 'same' | 'added' | 'removed' | 'changed' | 'moved'

export interface Op {
  kind: OpKind
  // block is the block in the newer text, or the removed block.
  block: Block
  // old is the block in the older text, for changed and moved blocks.
  old?: Block
  // parts is the word diff of a changed block, from old to block.
  parts?: ChangeObject<string>[]
  // moved is set on a changed block that also changed its position.
  moved?: boolean
}

export interface StructureSummary {
  added: number
  removed: number
  changed: number
  moved: number
  sectionsAdded: number
  sectionsRemoved: number
  sectionsRenamed: number
  sectionsMoved: number
}

const kindOf: Record<string, BlockKind> = {
  heading_open: 'heading',
  paragraph_open: 'paragraph',
  bullet_list_open: 'list',
  ordered_list_open: 'list',
  dl_open: 'list',
  fence: 'code',
  code_block: 'code',
  table_open: 'table',
  blockquote_open: 'quote',
  math_block: 'math',
  html_block: 'html',
  hr: 'rule',
}

// blocksOf splits a note into its top-level blocks, with the headings above each one.
export function blocksOf(src: string): Block[] {
  const { body, bodyLine } = splitFrontMatter(src)
  const lines = src.split('\n')
  const out: Block[] = []
  if (bodyLine > 0) out.push({ kind: 'frontmatter', text: lines.slice(0, bodyLine).join('\n').trimEnd(), path: [] })
  const bodyLines = body.split('\n')
  const stack: { level: number; title: string }[] = []
  for (const t of topBlocks(body)) {
    const text = bodyLines.slice(t.start, t.end).join('\n').trimEnd()
    const kind = kindOf[t.type] ?? (t.type.startsWith('container_') ? 'box' : 'other')
    if (kind === 'heading') {
      const level = Number(t.tag.slice(1)) || 1
      const title = text.split('\n')[0].replace(/^\s{0,3}#{1,6}\s*/, '').replace(/\s+#+\s*$/, '').trim() || text.split('\n')[0].trim()
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
      out.push({ kind, text, level, title, path: stack.map((s) => s.title) })
      stack.push({ level, title })
      continue
    }
    out.push({ kind, text, path: stack.map((s) => s.title) })
  }
  return out
}

const keyOf = (b: Block) => b.kind + '\u0000' + b.text.replace(/\s+/g, ' ').trim()

function words(s: string): string[] {
  return s.toLowerCase().match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
}

// similarity is the Dice coefficient of the word multisets: 1 for the same words, 0 for none in common.
export function similarity(a: string, b: string): number {
  const wa = words(a)
  const wb = words(b)
  if (wa.length === 0 && wb.length === 0) return 1
  const counts = new Map<string, number>()
  for (const w of wa) counts.set(w, (counts.get(w) ?? 0) + 1)
  let common = 0
  for (const w of wb) {
    const n = counts.get(w) ?? 0
    if (n > 0) {
      common++
      counts.set(w, n - 1)
    }
  }
  return (2 * common) / (wa.length + wb.length)
}

// CHANGED_AT is the similarity from which a removed and an added block count as one changed block.
const CHANGED_AT = 0.5
// MOVED_CHANGED_AT is the similarity a block needs to count as changed and moved, not removed and added.
const MOVED_CHANGED_AT = 0.8
// WORD_DIFF_LIMIT is the block size above which a changed block shows a line diff, which is faster.
const WORD_DIFF_LIMIT = 20_000

function textParts(a: string, b: string): ChangeObject<string>[] {
  return a.length + b.length > WORD_DIFF_LIMIT ? diffLines(a, b) : diffWordsWithSpace(a, b)
}

function comparable(a: Block, b: Block): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'heading') return a.level === b.level && similarity(a.title ?? '', b.title ?? '') >= CHANGED_AT
  return similarity(a.text, b.text) >= CHANGED_AT
}

// structureDiff compares two notes block by block. Blocks with the same text are the same, or moved when
// their position changed. A removed and an added block of the same kind with similar words are one changed block.
// The ops follow the order of the newer text, with each removed block where it was.
export function structureDiff(older: string, newer: string): { ops: Op[]; summary: StructureSummary } {
  const a = blocksOf(older)
  const b = blocksOf(newer)
  const parts = diffArrays(
    a.map(keyOf),
    b.map(keyOf),
  )

  // Hunks are the runs of removed and added blocks between unchanged ones.
  type Hunk = { removed: number[]; added: number[] }
  const seq: ({ same: [number, number] } | { hunk: Hunk })[] = []
  let ia = 0
  let ib = 0
  for (const p of parts) {
    const n = p.count ?? p.value.length
    if (!p.added && !p.removed) {
      for (let k = 0; k < n; k++) seq.push({ same: [ia++, ib++] })
      continue
    }
    let last = seq[seq.length - 1]
    if (!last || !('hunk' in last)) {
      last = { hunk: { removed: [], added: [] } }
      seq.push(last)
    }
    for (let k = 0; k < n; k++) {
      if (p.removed) last.hunk.removed.push(ia++)
      else last.hunk.added.push(ib++)
    }
  }

  // Moved: an added block whose exact text was removed somewhere else.
  const removedByKey = new Map<string, number[]>()
  for (const s of seq) if ('hunk' in s) for (const i of s.hunk.removed) removedByKey.set(keyOf(a[i]), [...(removedByKey.get(keyOf(a[i])) ?? []), i])
  const movedFrom = new Map<number, number>()
  const movedAway = new Set<number>()
  for (const s of seq) {
    if (!('hunk' in s)) continue
    for (const j of s.hunk.added) {
      const list = removedByKey.get(keyOf(b[j]))
      if (list?.length) {
        const i = list.shift()!
        movedFrom.set(j, i)
        movedAway.add(i)
      }
    }
  }

  // Changed: in each hunk, pair each removed block with the next similar added block, in order.
  const pairOf = new Map<number, number>()
  for (const s of seq) {
    if (!('hunk' in s)) continue
    const removed = s.hunk.removed.filter((i) => !movedAway.has(i))
    const added = s.hunk.added.filter((j) => !movedFrom.has(j))
    let from = 0
    for (const i of removed) {
      for (let k = from; k < added.length; k++) {
        if (comparable(a[i], b[added[k]])) {
          pairOf.set(added[k], i)
          from = k + 1
          break
        }
      }
    }
  }
  // Changed and moved: a block left over in one hunk can pair with one in another hunk. Headings pair by
  // their title, other blocks only when they are very similar, so unrelated text does not pair.
  const pairedAway = new Set(pairOf.values())
  const crossHunk = new Set<number>()
  const leftRemoved = seq.flatMap((s) => ('hunk' in s ? s.hunk.removed : [])).filter((i) => !movedAway.has(i) && !pairedAway.has(i))
  for (const s of seq) {
    if (!('hunk' in s)) continue
    for (const j of s.hunk.added) {
      if (movedFrom.has(j) || pairOf.has(j)) continue
      const k = leftRemoved.findIndex((i) => comparable(a[i], b[j]) && (b[j].kind === 'heading' || similarity(a[i].text, b[j].text) >= MOVED_CHANGED_AT))
      if (k < 0) continue
      pairOf.set(j, leftRemoved[k])
      pairedAway.add(leftRemoved[k])
      crossHunk.add(j)
      leftRemoved.splice(k, 1)
    }
  }

  const ops: Op[] = []
  for (const s of seq) {
    if ('same' in s) {
      ops.push({ kind: 'same', block: b[s.same[1]] })
      continue
    }
    for (const i of s.hunk.removed) if (!movedAway.has(i) && !pairedAway.has(i)) ops.push({ kind: 'removed', block: a[i] })
    for (const j of s.hunk.added) {
      const moved = movedFrom.get(j)
      if (moved !== undefined) {
        ops.push({ kind: 'moved', block: b[j], old: a[moved] })
        continue
      }
      const i = pairOf.get(j)
      if (i !== undefined) ops.push({ kind: 'changed', block: b[j], old: a[i], parts: textParts(a[i].text, b[j].text), moved: crossHunk.has(j) })
      else ops.push({ kind: 'added', block: b[j] })
    }
  }

  const summary: StructureSummary = { added: 0, removed: 0, changed: 0, moved: 0, sectionsAdded: 0, sectionsRemoved: 0, sectionsRenamed: 0, sectionsMoved: 0 }
  for (const op of ops) {
    if (op.kind === 'same') continue
    summary[op.kind]++
    if (op.block.kind !== 'heading') continue
    if (op.kind === 'added') summary.sectionsAdded++
    else if (op.kind === 'removed') summary.sectionsRemoved++
    else if (op.kind === 'changed') summary.sectionsRenamed++
    else if (op.kind === 'moved') summary.sectionsMoved++
  }
  return { ops, summary }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// summaryText says what changed in a few words, sections first.
export function summaryText(s: StructureSummary): string {
  const out: string[] = []
  if (s.sectionsAdded) out.push(plural(s.sectionsAdded, 'section added', 'sections added'))
  if (s.sectionsRemoved) out.push(plural(s.sectionsRemoved, 'section removed', 'sections removed'))
  if (s.sectionsRenamed) out.push(plural(s.sectionsRenamed, 'section renamed', 'sections renamed'))
  if (s.sectionsMoved) out.push(plural(s.sectionsMoved, 'section moved', 'sections moved'))
  const blocks = (n: number, sections: number) => n - sections
  if (blocks(s.added, s.sectionsAdded)) out.push(plural(blocks(s.added, s.sectionsAdded), 'block added', 'blocks added'))
  if (blocks(s.removed, s.sectionsRemoved)) out.push(plural(blocks(s.removed, s.sectionsRemoved), 'block removed', 'blocks removed'))
  if (blocks(s.changed, s.sectionsRenamed)) out.push(plural(blocks(s.changed, s.sectionsRenamed), 'block changed', 'blocks changed'))
  if (blocks(s.moved, s.sectionsMoved)) out.push(plural(blocks(s.moved, s.sectionsMoved), 'block moved', 'blocks moved'))
  return out.length ? out.join(' · ') : 'No changes'
}
