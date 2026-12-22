// Claude Code's session transcript: what actually entered an agent's context. An injected mail
// message is a `type:"user"` line whose content is the literal `<channel source="mail" …
// id="<nonce>" …>` envelope, with an ISO `timestamp`. The pane races the agent's own output.
//
// ~/.claude/projects/<escaped-cwd>/<sessionId>.jsonl, with every non-alphanumeric
// character of the cwd replaced by '-'. That is a Claude Code internal: a missing transcript is
// "unknown", never a failure.

import { openSync, readSync, closeSync, statSync, readdirSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

export function projectsRoot(): string {
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')
}

// The escaped-cwd directory name Claude Code uses for a given absolute cwd.
export function escapeCwd(absDir: string): string {
  return absDir.replace(/[^a-zA-Z0-9]/g, '-')
}

/**
 * Is this folder of `projects/` a job's session (workers/job-session.ts), by the name of the job's folder: `<home>/jobs/j-…` on a
 * worker, `<home>/local-jobs/run-N/j-…` on this computer? What a job spends is counted from its record (plan/job-costs.ts), so what
 * adds up transcripts leaves these out.
 */
export const isJobSessionDir = (name: string): boolean => /-(?:jobs|local-jobs-run-\d+)-j-[a-z0-9]{6,32}$/.test(name)

// Locate the transcript dir for a cwd, tolerant of escaping drift: exact escape
// first, else the project dir whose name best matches (longest endsWith either
// way). Returns null if nothing plausible exists.
export function transcriptDir(absDir: string, root = projectsRoot(), exact = false): string | null {
  // Claude Code names the folder after the REAL path, so a folder reached through a link (a moved agent's old
  // path) is looked up by that first, and by the text only after.
  const names = cwdKeys(absDir)
  for (const n of names) if (existsSync(join(root, n))) return join(root, n)
  if (exact) return null // a suffix match can land on another agent's folder: counting wants only its own
  for (const esc of names) {
    try {
      const cands = readdirSync(root).filter(d => d.endsWith(esc) || esc.endsWith(d))
      cands.sort((a, b) => b.length - a.length) // most specific match wins
      if (cands[0]) return join(root, cands[0])
    } catch {}
  }
  return null
}

/** The names Claude Code may have given this cwd's folder: its real path first, then the text as given. */
export function cwdKeys(absDir: string): string[] {
  let real = absDir
  try { real = realpathSync(absDir) } catch { /* not there: the text */ }
  return [...new Set([real, absDir].map(escapeCwd))]
}

// The live session's transcript = the most-recently-modified .jsonl (it's the one
// actively being appended to).
export function activeTranscript(absDir: string, root = projectsRoot()): string | null {
  const dir = transcriptDir(absDir, root)
  if (!dir) return null
  try {
    let best: string | null = null
    let bestM = -1
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const m = statSync(join(dir, f)).mtimeMs
      if (m > bestM) { bestM = m; best = join(dir, f) }
    }
    return best
  } catch {
    return null
  }
}

// Current byte length of a file (the offset to start scanning from AFTER we write
// a probe, so we only ever read content appended since). 0 if unreadable.
export function fileSize(file: string): number {
  try { return statSync(file).size } catch { return 0 }
}

// Scan [fromOffset, EOF) for an injected record carrying `nonce`; its timestamp if found.
// `fromOffset` is the size BEFORE the probe was written, so the line can't straddle it.
export function scanInjection(file: string, nonce: string, fromOffset = 0): { ts: string | null } {
  let size: number
  try { size = statSync(file).size } catch { return { ts: null } }
  if (size <= fromOffset) return { ts: null }
  const len = size - fromOffset
  const buf = Buffer.allocUnsafe(len)
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return { ts: null }
  }
  try {
    readSync(fd, buf, 0, len, fromOffset)
  } catch {
    return { ts: null }
  } finally {
    closeSync(fd)
  }
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line.includes(nonce)) continue
    try {
      const o = JSON.parse(line) as { message?: { content?: unknown }; timestamp?: string }
      const content = o?.message?.content
      const s = typeof content === 'string' ? content : JSON.stringify(content ?? '')
      if (s.includes(nonce)) return { ts: typeof o.timestamp === 'string' ? o.timestamp : null }
    } catch {
      // partial/garbled line — ignore
    }
  }
  return { ts: null }
}

export const TAIL_BYTES = 256 * 1024
/** One retry: a long burst of tool results can push the newest assistant turn out of the small one. */
export const WIDE_TAIL_BYTES = 4 * 1024 * 1024

/** The last `tailBytes` of `file`. `truncated`: it starts mid-file, so its first line is a
 *  fragment. Null when the file is empty or cannot be read. */
export function readTail(file: string, tailBytes: number): { text: string; truncated: boolean } | null {
  const t = readTailBytes(file, tailBytes)
  return t && { text: t.bytes.toString('utf8'), truncated: t.truncated }
}

/** The same, as bytes: a reader that decodes only the lines it wants never holds the whole as a string. */
export function readTailBytes(file: string, tailBytes: number): { bytes: Buffer; truncated: boolean } | null {
  let size: number
  try {
    size = statSync(file).size
  } catch {
    return null
  }
  if (size === 0) return null
  const start = Math.max(0, size - tailBytes)
  const len = size - start
  const buf = Buffer.allocUnsafe(len)
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return null
  }
  try {
    readSync(fd, buf, 0, len, start)
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
  return { bytes: buf, truncated: start > 0 }
}
