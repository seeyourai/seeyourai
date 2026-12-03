// A menu on a terminal screen (Claude Code's startup questions): its rows and where
// the cursor is. Pure. A row is a line whose text starts in the same column as the
// cursor row's, next to it; deeper lines are a row's description.

const CURSOR = '❯'

export interface Menu {
  rows: string[]
  /** Which row the cursor is on. */
  at: number
}

export function parseMenu(pane: string): Menu | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''))
  let c = -1
  // The last cursor with a row next to it: text above may quote one.
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = new RegExp(`^(\\s*${CURSOR}\\s+)\\S`).exec(lines[i]!)
    if (!m) continue
    const col = m[1]!.length
    const rowAt = (j: number): 'row' | 'more' | 'end' => {
      const l = lines[j]
      if (l === undefined || !l.trim()) return 'end'
      const indent = l.length - l.trimStart().length
      if (j !== i && l.trimStart().startsWith(CURSOR)) return 'end'
      return j === i || indent === col ? 'row' : indent > col ? 'more' : 'end'
    }
    const rows: string[] = [lines[i]!.slice(col).trim()]
    let at = 0
    for (let j = i - 1; rowAt(j) !== 'end'; j--) if (rowAt(j) === 'row') { rows.unshift(lines[j]!.trim()); at++ }
    for (let j = i + 1; rowAt(j) !== 'end'; j++) if (rowAt(j) === 'row') rows.push(lines[j]!.trim())
    if (rows.length < 2) continue
    c = at
    return rows.length <= 20 ? { rows, at: c } : null
  }
  return null
}
