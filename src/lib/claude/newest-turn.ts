// The newest turn, and the newest message in, across an agent's transcripts.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { projectsRoot, readTail, TAIL_BYTES, transcriptDir, WIDE_TAIL_BYTES } from '../core/transcript.ts'
import { type AssistantTurn, newestAssistantTurn } from './assistant-turn.ts'
import { newestInboundMs } from './inbound.ts'

// idle-clear leaves a trail of fresh, empty sessions with no assistant turn, so
// the newest file is often not the one holding the newest assistant record.
const LOOKBACK_FILES = 60

function newestInFile(file: string): AssistantTurn | null {
  const small = readTail(file, TAIL_BYTES)
  if (!small) return null
  const hit = newestAssistantTurn(small.text, small.truncated)
  if (hit || !small.truncated) return hit
  // A long tool-result burst can push the newest assistant turn out of a small
  // window; widen once, never read from the front.
  const big = readTail(file, WIDE_TAIL_BYTES)
  return big ? newestAssistantTurn(big.text, big.truncated) : null
}

/** The newest assistant turn across the newest LOOKBACK_FILES top-level sessions. Sub-agent
 *  transcripts are ignored. Never throws; null = unknown. */
export function findNewestAssistantTurn(botDir: string, root = projectsRoot()): AssistantTurn | null {
  try {
    const dir = transcriptDir(botDir, root)
    if (!dir) return null
    const files: { path: string; m: number }[] = []
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const path = join(dir, f)
      try {
        const st = statSync(path)
        if (st.isFile()) files.push({ path, m: st.mtimeMs })
      } catch {}
    }
    files.sort((a, b) => b.m - a.m)
    for (const { path } of files.slice(0, LOOKBACK_FILES)) {
      const t = newestInFile(path)
      if (t) return t
    }
    return null
  } catch {
    return null
  }
}

/** When the newest real inbound message arrived (lib/claude/inbound.ts), over the same newest sessions; null = none found. */
export function findNewestInboundMs(botDir: string, root = projectsRoot()): number | null {
  try {
    const dir = transcriptDir(botDir, root)
    if (!dir) return null
    const files: { path: string; m: number }[] = []
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      try {
        const st = statSync(join(dir, f))
        if (st.isFile()) files.push({ path: join(dir, f), m: st.mtimeMs })
      } catch {}
    }
    files.sort((a, b) => b.m - a.m)
    let best: number | null = null
    for (const { path } of files.slice(0, LOOKBACK_FILES)) {
      const small = readTail(path, TAIL_BYTES)
      if (!small) continue
      let ms = newestInboundMs(small.text, small.truncated)
      if (ms === null && small.truncated) {
        const big = readTail(path, WIDE_TAIL_BYTES)
        if (big) ms = newestInboundMs(big.text, big.truncated)
      }
      if (ms !== null && (best === null || ms > best)) best = ms
      if (best !== null) break // newest session holding one is the newest
    }
    return best
  } catch {
    return null
  }
}
