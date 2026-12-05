// What model is this bot running on? BOT_CMD's `--model` is rarely set and never sees a
// `/model` switch; the transcript's newest `type:"assistant"` line has the `message.model`
// that answered.
//
// Only a bounded tail is read (transcripts reach hundreds of MB), then once a bigger one: a
// burst of tool results can fill the first.
//
// `<synthetic>` (any model starting with `<`) is a local notice or API-error stand-in, so it
// is skipped. The fleet endpoint polls this: every error is null, never a throw.

import { activeTranscript, projectsRoot, readTail, TAIL_BYTES, WIDE_TAIL_BYTES } from './transcript.ts'

export interface ObservedModel {
  model: string
  at: string // ISO timestamp of the transcript line the model was read from
}

/** Scan a tail-read chunk backwards for the newest real (non-synthetic) model. */
function newestModelInTail(tail: string, truncated: boolean): ObservedModel | null {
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
