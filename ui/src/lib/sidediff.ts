import { diffLines, diffWordsWithSpace, type ChangeObject } from 'diff'

export interface Side {
  // no is the line number in its text, from 1.
  no: number
  text: string
}

export type RowKind = 'same' | 'changed' | 'removed' | 'added'

export interface Row {
  kind: RowKind
  left?: Side
  right?: Side
  // parts is the word diff of a changed row, from left to right.
  parts?: ChangeObject<string>[]
}

export type Item = { row: Row } | { fold: number; rows: Row[] }

// WORD_DIFF_LIMIT is the length of a line pair above which a changed row has no word diff.
const WORD_DIFF_LIMIT = 5000

function splitLines(value: string): string[] {
  const lines = value.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

// sideBySide aligns two texts in rows: unchanged lines side by side, a removed run next to the added run
// that replaces it, line by line, and the extra lines of the longer run against an empty side.
export function sideBySide(older: string, newer: string): Row[] {
  const rows: Row[] = []
  let l = 1
  let r = 1
  // ignoreNewlineAtEof keeps a last line without a newline from showing as changed when a line is added after it.
  const parts = diffLines(older, newer, { ignoreNewlineAtEof: true })
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const lines = splitLines(p.value)
    if (!p.added && !p.removed) {
      for (const text of lines) rows.push({ kind: 'same', left: { no: l++, text }, right: { no: r++, text } })
      continue
    }
    if (p.removed) {
      const next = parts[i + 1]
      const added = next?.added ? splitLines(next.value) : []
      if (next?.added) i++
      for (let k = 0; k < Math.max(lines.length, added.length); k++) {
        const left = k < lines.length ? { no: l++, text: lines[k] } : undefined
        const right = k < added.length ? { no: r++, text: added[k] } : undefined
        if (left && right) {
          const parts = left.text.length + right.text.length <= WORD_DIFF_LIMIT ? diffWordsWithSpace(left.text, right.text) : undefined
          rows.push({ kind: 'changed', left, right, parts })
        } else rows.push({ kind: left ? 'removed' : 'added', left, right })
      }
      continue
    }
    for (const text of lines) rows.push({ kind: 'added', right: { no: r++, text } })
  }
  return rows
}

// fold keeps context lines around each change and folds longer runs of unchanged rows.
export function fold(rows: Row[], context = 3): Item[] {
  const out: Item[] = []
  let i = 0
  while (i < rows.length) {
    if (rows[i].kind !== 'same') {
      out.push({ row: rows[i++] })
      continue
    }
    let j = i
    while (j < rows.length && rows[j].kind === 'same') j++
    const keepBefore = i === 0 ? 0 : context
    const keepAfter = j === rows.length ? 0 : context
    if (j - i <= keepBefore + keepAfter + 1) {
      for (let k = i; k < j; k++) out.push({ row: rows[k] })
    } else {
      for (let k = i; k < i + keepBefore; k++) out.push({ row: rows[k] })
      out.push({ fold: j - i - keepBefore - keepAfter, rows: rows.slice(i + keepBefore, j - keepAfter) })
      for (let k = j - keepAfter; k < j; k++) out.push({ row: rows[k] })
    }
    i = j
  }
  return out
}
