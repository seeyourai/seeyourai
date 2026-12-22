// Front matter: the `key: value` block between `---` lines at the top of a SKILL.md or a memory note.

// Minimal YAML-frontmatter reader: we only need scalar `key: value` pairs from
// the top block, which is all SKILL.md and memory files use. Avoids pulling a
// YAML dependency into the daemon for three fields.
export function frontmatter(text: string): Record<string, string> {
  if (!text.startsWith('---')) return {}
  const end = text.indexOf('\n---', 3)
  if (end === -1) return {}
  const out: Record<string, string> = {}
  for (const line of text.slice(3, end).split('\n')) {
    // `\S`, so a long run of blanks is looked at once: with `\s*(.*)` a line of 250,000 of them held the program for over 8 seconds.
    const m = /^([A-Za-z_][\w-]*):\s*(\S.*)?$/.exec(line.trim())
    if (!m) continue
    let v = (m[2] ?? '').trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]!] = v
  }
  return out
}
