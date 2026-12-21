// Read/write bot declaration `.env` files (bots/<name>.env, config/bot.env): KEY=VALUE or
// KEY='quoted value' lines, the shape setLiveEnvLine writes. Deliberately not a shell parser:
// no variable expansion, no command substitution.

export type EnvRecord = Record<string, string>

const ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

function unquote(raw: string): string {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/'\\''/g, "'")
  }
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\$`])/g, '$1')
  }
  return raw
}

// Bare if only shell-safe chars, else single-quoted with embedded quotes as '\''.
export function quoteIfNeeded(v: string): string {
  if (/^[A-Za-z0-9_./:@-]+$/.test(v)) return v
  return `'${v.replace(/'/g, "'\\''")}'`
}

export function parseEnvFile(text: string): EnvRecord {
  const out: EnvRecord = {}
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (line === '' || line.trimStart().startsWith('#')) continue
    const m = ASSIGN_RE.exec(line)
    if (!m) continue
    out[m[1]!] = unquote(m[2]!)
  }
  return out
}

/**
 * Set (null = remove) one key, changing nothing else: the one live line is
 * replaced where it stands, or the key is appended. Two live lines are refused
 * rather than guessed at (the last one wins when read, so editing the first would
 * silently do nothing). Commented-out lines are left alone.
 */
export function setLiveEnvLine(text: string, key: string, value: string | null): string {
  const re = new RegExp(`^${key}=[^\\r\\n]*`, 'gm')
  const hits = text.match(re)?.length ?? 0
  if (hits > 1) throw new Error(`${key} is set ${hits} times — fix the .env by hand`)
  if (value === null) return text.replace(new RegExp(`^${key}=[^\\r\\n]*(?:\\r?\\n|$)`, 'm'), '')
  const line = `${key}=${quoteIfNeeded(value)}`
  if (hits === 1) return text.replace(re, () => line)
  return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`
}
