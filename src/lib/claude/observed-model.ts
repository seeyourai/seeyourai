// What model is this bot running on? BOT_CMD's `--model` is rarely set and never sees a
// `/model` switch; the transcript's newest `type:"assistant"` line has the `message.model`
// that answered.
//
// Only a bounded tail is read (transcripts reach hundreds of MB), then once a bigger one: a
// burst of tool results can fill the first.
//
// `<synthetic>` (any model starting with `<`) is a local notice or API-error stand-in, so it
// is skipped. The fleet endpoint polls this: every error is null, never a throw.

import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { activeTranscript, projectsRoot, readTail, TAIL_BYTES, WIDE_TAIL_BYTES } from '../core/transcript.ts'

export interface ObservedModel {
  model: string
  at: string // ISO timestamp of the transcript line the model was read from
}

/** Scan a tail-read chunk backwards for the newest real (non-synthetic) model. */
export function newestModelInTail(tail: string, truncated: boolean): ObservedModel | null {
  const lines = tail.split('\n')
  // A TRUNCATED read starts mid-line, so its first line goes. Not otherwise: a fresh
  // transcript can be a handful of lines.
  if (truncated) lines.shift()
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.includes('"type":"assistant"')) continue
    // Cheap substring gate before JSON.parse — most candidate lines still
    // won't carry a model (tool_use-only turns, etc.), and parsing every one
    // would defeat the point of bounding the read.
    if (!line.includes('"model"')) continue
    let o: { timestamp?: string; message?: { model?: string } }
    try {
      o = JSON.parse(line)
    } catch {
      continue // partial/garbled line — the file may be being appended to live
    }
    const model = o?.message?.model
    if (typeof model !== 'string' || !model || model.startsWith('<')) continue
    if (typeof o.timestamp !== 'string') continue
    return { model, at: o.timestamp }
  }
  return null
}

/** The model observed on the newest assistant turn in `botDir`'s live session,
 *  or null if it can't be determined (no session, no assistant turn in the
 *  scanned tail, or any I/O error). Never throws. */
export async function observedModel(botDir: string, root = projectsRoot()): Promise<ObservedModel | null> {
  try {
    const transcript = activeTranscript(botDir, root)
    return transcript ? transcriptModel(transcript) : null
  } catch {
    return null
  }
}

/** The same, for one transcript file. */
export function transcriptModel(transcript: string): ObservedModel | null {
  try {
    const small = readTail(transcript, TAIL_BYTES)
    if (small) {
      const hit = newestModelInTail(small.text, small.truncated)
      if (hit) return hit
      // The whole file already fit in the small read — a wider one would read
      // the exact same bytes, so there is nothing left to find.
      if (!small.truncated) return null
    }

    // A bot mid-way through a long tool-result burst can push the newest
    // assistant turn outside a small window — widen once before giving up.
    const big = readTail(transcript, WIDE_TAIL_BYTES)
    if (big) {
      const hit = newestModelInTail(big.text, big.truncated)
      if (hit) return hit
    }

    return null
  } catch {
    return null
  }
}

/** What the memo needs of the file system, injectable for tests. */
export interface ModelIo {
  stat(file: string): { size: number; mtimeMs: number; ino: number } | null
  /** The bytes in [from, to). */
  read(file: string, from: number, to: number): Buffer
  /** The whole bounded read (transcriptModel). */
  full(file: string): ObservedModel | null
}

export const nodeModelIo: ModelIo = {
  stat(file) {
    try {
      const s = statSync(file)
      return { size: s.size, mtimeMs: s.mtimeMs, ino: s.ino }
    } catch {
      return null
    }
  },
  read(file, from, to) {
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.allocUnsafe(Math.max(0, to - from))
      const n = buf.length ? readSync(fd, buf, 0, buf.length, from) : 0
      return buf.subarray(0, n)
    } finally {
      closeSync(fd)
    }
  },
  full: transcriptModel,
}

interface MemoEntry { size: number; mtimeMs: number; ino: number; offset: number; value: ObservedModel | null }

/**
 * transcriptModel, remembered per file. An unchanged file costs a stat. A file that grew is read
 * only from where the last read ended, and the newest real model in that part (when there is one)
 * is the answer: whatever it holds is newer than all before it. A file that shrank or was replaced
 * (new inode) is read again with the bounded tail read. Entries are a model name and a time, at
 * most `max` of them.
 */
export function createModelMemo(io: ModelIo = nodeModelIo, max = 200) {
  const entries = new Map<string, MemoEntry>()
  const keep = (file: string, e: MemoEntry) => {
    entries.delete(file)
    entries.set(file, e)
    if (entries.size > max) entries.delete(entries.keys().next().value!)
  }
  return {
    get size() { return entries.size },
    get(file: string): ObservedModel | null {
      try {
        const st = io.stat(file)
        if (!st) { entries.delete(file); return null }
        const prev = entries.get(file)
        if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs && prev.ino === st.ino) {
          keep(file, prev)
          return prev.value
        }
        if (prev && prev.ino === st.ino && st.size >= prev.offset && st.size - prev.offset <= TAIL_BYTES) {
          const buf = io.read(file, prev.offset, st.size)
          const nl = buf.lastIndexOf(10)
          const hit = nl >= 0 ? newestModelInTail(buf.subarray(0, nl + 1).toString('utf8'), false) : null
          keep(file, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, offset: prev.offset + nl + 1, value: hit ?? prev.value })
          return hit ?? prev.value
        }
        const value = io.full(file)
        // Where the last complete line ends, so a line still being written is read whole next time.
        const from = Math.max(0, st.size - TAIL_BYTES)
        const nl = io.read(file, from, st.size).lastIndexOf(10)
        const offset = nl >= 0 ? from + nl + 1 : from === 0 ? 0 : st.size
        keep(file, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, offset, value })
        return value
      } catch {
        return null
      }
    },
  }
}

const memo = createModelMemo()

/** observedModel with the memo: what the fleet poll asks for. */
export async function observedModelCached(botDir: string, root = projectsRoot()): Promise<ObservedModel | null> {
  try {
    const transcript = activeTranscript(botDir, root)
    return transcript ? memo.get(transcript) : null
  } catch {
    return null
  }
}
