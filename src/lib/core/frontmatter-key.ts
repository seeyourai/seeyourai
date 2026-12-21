// One `key:` field of a Markdown file's frontmatter, read the way schedule files always have been (not a full YAML parser).

/** A leading and a trailing double quote, each on its own (not as a pair), then the same for single quotes. */
function stripQuotes(s: string): string {
  let out = s.replace(/^"/, '').replace(/"$/, '')
  out = out.replace(/^'/, '').replace(/'$/, '')
  return out
}

/** The first `key:` field of the FIRST `---`-delimited frontmatter block, as written; null if absent. */
export function rawFrontmatterKey(text: string, key: string): string | null {
  const prefix = `${key}:`
  let fenceCount = 0
  for (const line of text.split(/\r?\n/)) {
    if (line === '---') {
      fenceCount++
      continue
    }
    if (fenceCount === 1 && line.startsWith(prefix)) return line.slice(prefix.length).replace(/^\s+/, '')
  }
  return null
}

/** The first `key:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if absent. */
export function parseFrontmatterKey(text: string, key: string): string | null {
  const value = rawFrontmatterKey(text, key)
  return value === null ? null : stripQuotes(value)
}
