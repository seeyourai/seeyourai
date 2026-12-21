// What a Claude Agent SDK agent did, for the dashboard to show in place of a terminal: the
// messages it was given, the text it wrote, a short line per tool it used (never the tool's
// input), and each turn's end. JSON lines in `.watchdog/sdk-transcript.jsonl` (outside git: the
// state folder ignores itself), every string redacted before it is written.

import { appendFileSync, closeSync, mkdirSync, openSync, readSync, renameSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { redactSecrets } from '../../lib/core/redact-secrets.ts'

export type TranscriptKind = 'user' | 'assistant' | 'tool' | 'result' | 'note' | 'error'

export interface TranscriptEntry {
  at: number
  kind: TranscriptKind
  text: string
  turn?: string
  source?: string
  /** A tool's name, for kind tool. */
  tool?: string
  /** For kind result. */
  ok?: boolean
  costUsd?: number
}

/** Past this, the file is rotated to `<name>.1` and started again. */
export const TRANSCRIPT_MAX_BYTES = 2_000_000

export function appendTranscript(file: string, e: TranscriptEntry, secrets: readonly string[] = []): void {
  const clean: TranscriptEntry = { ...e, text: redactSecrets(e.text, secrets) }
  if (clean.tool) clean.tool = redactSecrets(clean.tool, secrets)
  mkdirSync(dirname(file), { recursive: true })
  try {
    if (statSync(file).size > TRANSCRIPT_MAX_BYTES) renameSync(file, `${file}.1`)
  } catch {
    // no file yet
  }
  appendFileSync(file, `${JSON.stringify(clean)}\n`, { mode: 0o600 })
}

/** The sync file reads readTranscript needs, injectable so a test can count bytes. */
export interface TailFs {
  size(file: string): number
  /** Read `length` bytes from `at`; fewer at the end of the file. */
  read(file: string, at: number, length: number): Buffer
}

export const nodeTailFs: TailFs = {
  size: file => statSync(file).size,
  read: (file, at, length) => {
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(length)
      const n = readSync(fd, buf, 0, length, at)
      return buf.subarray(0, n)
    } finally {
      closeSync(fd)
    }
  },
}

const TAIL_START_BYTES = 64 * 1024

/** The last `limit` entries, oldest first. Lines that do not parse are skipped. The file is read
 *  from its end, a doubling window at a time, until `limit` entries are found or the start is reached. */
export function readTranscript(file: string, limit = 200, fs: TailFs = nodeTailFs): TranscriptEntry[] {
  if (limit <= 0) return []
  let size: number
  try {
    size = fs.size(file)
  } catch {
    return []
  }
  let window = TAIL_START_BYTES
  for (;;) {
    const start = Math.max(0, size - window)
    let buf: Buffer
    try {
      buf = fs.read(file, start, size - start)
    } catch {
      return []
    }
    let text = buf.toString('utf8')
    // A window that starts mid-file begins inside a line: drop that partial first line.
    if (start > 0) {
      const nl = text.indexOf('\n')
      text = nl < 0 ? '' : text.slice(nl + 1)
    }
    const out: TranscriptEntry[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const v = JSON.parse(line) as TranscriptEntry
        if (typeof v.at === 'number' && typeof v.kind === 'string' && typeof v.text === 'string') out.push({ ...v, text: redactSecrets(v.text) })
      } catch {
        // a torn last line
      }
    }
    if (out.length >= limit || start === 0) return out.slice(-limit)
    window *= 2
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** One safe line about a tool call: what it touched, never what it was given. */
export function toolSummary(name: string, input: Record<string, unknown>, botDir: string): string {
  const path = str(input.file_path) || str(input.path)
  const rel = path.startsWith(`${botDir}/`) ? path.slice(botDir.length + 1) : path ? basename(path) : ''
  switch (name) {
    case 'Read': return rel ? `read ${rel}` : 'read a file'
    case 'Write': return rel ? `wrote ${rel}` : 'wrote a file'
    case 'Edit': return rel ? `edited ${rel}` : 'edited a file'
    case 'Glob': return 'listed files'
    case 'Grep': return 'searched files'
    case 'mcp__web__reply': return `replied on web${str(input.thread) ? ` (thread ${str(input.thread)})` : ''}`
    case 'mcp__web__react': return 'reacted on web'
    case 'mcp__web__ask': return 'asked a question on web'
    case 'mcp__mail__send_mail': return `sent mail${str(input.to) ? ` to ${str(input.to)}` : ''}`
    default: return name.startsWith('mcp__') ? `used ${name.slice(5).replace('__', ' ')}` : `used ${name}`
  }
}
