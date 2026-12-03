// `seeyourai idle-fit`: compute IDLE_CLEAR_MINUTES from a bot's OWN activity history. There is
// no good default: some bots have many 5-20 min pauses that DO resume.
//
// This half reads the gaps out of the transcripts; lib/bot/idle-fit.ts fits and formats them.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectsRoot, transcriptDir } from '../lib/claude/transcript.ts'

const TS = /"timestamp":"([^"]+)"/

/** Completed inter-activity gaps, in minutes, across every session of a bot. */
export function gapsForBotDir(botDir: string, root = projectsRoot()): number[] {
  const dir = transcriptDir(botDir, root)
  if (!dir) return []
  const gaps: number[] = []
  let files: string[]
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.jsonl'))
  } catch {
    return []
  }
  for (const f of files) {
    const stamps: number[] = []
    let text: string
    try {
      text = readFileSync(join(dir, f), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const m = TS.exec(line)
      if (!m) continue
      const t = Date.parse(m[1]!)
      if (Number.isFinite(t)) stamps.push(t)
    }
    stamps.sort((a, b) => a - b)
    // The final gap (last record -> now) is still open; counting it would bias toward "idle".
    for (let i = 1; i < stamps.length; i++) {
      const g = (stamps[i]! - stamps[i - 1]!) / 60_000
      if (g > 0) gaps.push(g)
    }
  }
  return gaps
}
