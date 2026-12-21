// The file half of the dream log: `<home>/data/<agent>/dream/{state.json,log.jsonl}`. It lives in the data
// folder, not the brain, so a message cannot talk the agent into moving its own cursor.

import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { dreamLogText, parseDreamState, type DreamLogLine, type DreamState } from './dream-log.ts'

export const dreamDir = (home: string, agent: string): string => join(agentDataDir(home, agent), 'dream')
export const dreamStatePath = (home: string, agent: string): string => join(dreamDir(home, agent), 'state.json')
export const dreamLogPath = (home: string, agent: string): string => join(dreamDir(home, agent), 'log.jsonl')

/** The state on disk, or null when there is none or it is damaged. */
export function readDreamState(home: string, agent: string): DreamState | null {
  try { return parseDreamState(readFileSync(dreamStatePath(home, agent), 'utf8')) } catch { return null }
}

/** Writes state.json through a temp file and a rename. Never throws: a log that cannot be written must not stop a dream. */
export function writeDreamState(home: string, agent: string, s: DreamState): boolean {
  try {
    const dir = dreamDir(home, agent)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = join(dir, `.state.json.${process.pid}.tmp`)
    writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, dreamStatePath(home, agent))
    return true
  } catch { return false }
}

/** Appends one line to log.jsonl. Never throws. */
export function appendDreamLog(home: string, agent: string, l: DreamLogLine): boolean {
  try {
    mkdirSync(dreamDir(home, agent), { recursive: true, mode: 0o700 })
    appendFileSync(dreamLogPath(home, agent), dreamLogText(l), { mode: 0o600 })
    return true
  } catch { return false }
}
