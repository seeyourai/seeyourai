// Segments of an append-only history file (SYA-455, docs/design/history-at-scale.md 2.2).
//
// A file such as threads/main.jsonl may have finished months moved behind it:
//
//   threads/main.jsonl                 live
//   threads/main.archive/2026-11.jsonl immutable, in name order
//   threads/main.archive/2026-11.meta.json   { messages, firstTs, lastTs, title, bytes, sha256 }
//
// A reader's history is `archives in name order, then the live file`. Readers depend only on that
// ORDER, never on the dates in the lines. Nothing here writes an archive (web threads roll in
// lib/channels/thread-roll.ts); with no archive folder every function answers exactly as for the live file alone.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** `<dir>/main.jsonl` -> `<dir>/main.archive`. */
export function archiveDirOf(live: string): string {
  return join(dirname(live), `${basename(live).replace(/\.jsonl$/, '')}.archive`)
}

/** An archive's name: a `.jsonl` file (the meta files end in `.meta.json`). */
function isSegmentName(name: string): boolean {
  return name.endsWith('.jsonl') && !name.startsWith('.')
}

/** The archive files of a live file, in name order (oldest first); none when there is no archive folder. */
export function archiveFilesSync(live: string): string[] {
  const dir = archiveDirOf(live)
  try { return readdirSync(dir).filter(isSegmentName).sort().map(n => join(dir, n)) } catch { return [] }
}

/** Like archiveFilesSync; `list` lets a caller with an injected file system say what is in the folder. */
export async function archiveFiles(live: string, list?: (dir: string) => Promise<string[]>): Promise<string[]> {
  const dir = archiveDirOf(live)
  try { return (await (list ?? readdir)(dir)).filter(isSegmentName).sort().map(n => join(dir, n)) } catch { return [] }
}

/** Archives (oldest first) then the live file, which is always last whether or not it exists yet. */
export function listSegmentsSync(live: string): string[] {
  return [...archiveFilesSync(live), live]
}
export async function listSegments(live: string, list?: (dir: string) => Promise<string[]>): Promise<string[]> {
  return [...(await archiveFiles(live, list)), live]
}

/** What an archive's meta file says of it. */
export interface SegmentMeta {
  messages: number
  firstTs: string | null
  lastTs: string | null
  title: string | null
  bytes: number
  sha256?: string
}

export function segmentMetaPath(segment: string): string {
  return segment.replace(/\.jsonl$/, '.meta.json')
}

/**
 * The meta of an archive, or null: no meta file, a damaged one, or one that no longer fits the
 * archive (its `bytes` is not the file's size: a meta is ignored until its `.jsonl` exists, and
 * is never trusted against a different file).
 */
export function readSegmentMeta(segment: string): SegmentMeta | null {
  try {
    return parseSegmentMeta(readFileSync(segmentMetaPath(segment), 'utf8'), statSync(segment).size)
  } catch { return null }
}

/** A meta file's text, checked against the archive's size (null when it is damaged or for another file). */
export function parseSegmentMeta(text: string, archiveBytes: number): SegmentMeta | null {
  try {
    const m = JSON.parse(text) as Partial<SegmentMeta>
    if (!m || typeof m.messages !== 'number' || typeof m.bytes !== 'number' || !Number.isInteger(m.messages) || m.messages < 0) return null
    if (archiveBytes !== m.bytes) return null
    const s = (v: unknown) => (typeof v === 'string' ? v : null)
    return { messages: m.messages, firstTs: s(m.firstTs), lastTs: s(m.lastTs), title: s(m.title), bytes: m.bytes, sha256: s(m.sha256) ?? undefined }
  } catch { return null }
}

/** All the lines of a live file and its archives, oldest first, as one text; for a reader that wants everything anyway. */
export function readAllSegmentsSync(live: string): string {
  let out = ''
  for (const f of listSegmentsSync(live)) {
    try {
      const t = readFileSync(f, 'utf8')
      out += t && !t.endsWith('\n') && f !== live ? `${t}\n` : t
    } catch { /* the live file may not exist yet */ }
  }
  return out
}
