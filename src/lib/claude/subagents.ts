// How many sub-agents is this bot running? They are in-process, so `ps` is blind to them. The
// witness is Claude Code's transcript tree:
//
//   ~/.claude/projects/<escaped-cwd>/<sessionId>.jsonl          ← parent session
//   ~/.claude/projects/<escaped-cwd>/<sessionId>/subagents/
//        agent-<id>.jsonl        ← live-appended while the agent runs
//        agent-<id>.meta.json    ← written once at spawn (type, description)
//
// No file has a status. A STOP is a `<task-notification>` with `<task-id>…</task-id>` in the
// PARENT transcript (task-notification.ts decides which lines are real ones). Running = an
// agent file with no stop, or with an mtime LATER than its newest stop (an agent resumed via
// SendMessage appends again).
//
// Traps:
//   1. "tool_use without tool_result" does not work: an async launch gets a receipt at once.
//   2. A notification can land ONLY as a `queue-operation` entry, not as `type:"user"`.
//   3. Background Bash tasks emit the same notification. Joining on the agent FILENAME's id
//      drops them.
//   4. An agent killed without a notification leaves its file forever: the freshness window.
//   5. A tool result that QUOTES a notification (a Read or grep of a transcript) carries the
//      same tag and stops nothing.
//
// Polled for every bot, and a parent transcript can be hundreds of MB, so the mtime filter
// comes FIRST and usually the transcript is never opened. Every error is 0.

import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { stoppedTaskIds, TASK_TAG, type NotificationEntry } from './task-notification.ts'
import { activeTranscript, projectsRoot } from './transcript.ts'

/** An agent file untouched this long is a zombie, not a worker. */
const FRESH_MS = 30 * 60_000
/** mtime vs. notification timestamp are two different clocks writing near the
 *  same instant — require a real gap before calling an agent resumed. */
const RESUME_SLACK_MS = 2_000

const AGENT_FILE = /^agent-(.+)\.jsonl$/

/** Newest stop time (ms) per task-id, from the parent transcript. Streams the
 *  file line by line — it is far too big to read whole. */
async function stopTimes(transcript: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const rl = createInterface({ input: createReadStream(transcript, 'utf8'), crlfDelay: Infinity })
  try {
    for await (const line of rl) {
      // Cheap substring gate — only a handful of lines in a session are ever
      // notifications, and JSON.parse on the rest would dominate the cost.
      if (!line.includes(TASK_TAG)) continue
      let o: NotificationEntry & { timestamp?: string }
      try {
        o = JSON.parse(line)
      } catch {
        continue // partial/garbled line — the file is being appended to live
      }
      const ids = stoppedTaskIds(o)
      if (ids.length === 0) continue
      const ts = Date.parse(o.timestamp ?? '')
      if (!Number.isFinite(ts)) continue
      for (const id of ids) {
        if (ts > (out.get(id) ?? -1)) out.set(id, ts)
      }
    }
  } finally {
    rl.close()
  }
  return out
}

/** Count the sub-agents currently running under `botDir`'s live session. 0 on
 *  anything unexpected — a missing tree, an unreadable transcript, no session. */
export async function countActiveSubagents(botDir: string, root = projectsRoot()): Promise<number> {
  try {
    const transcript = activeTranscript(botDir, root)
    if (!transcript) return 0
    const sessionId = basename(transcript, '.jsonl')
    const dir = join(dirname(transcript), sessionId, 'subagents')

    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return 0 // no sub-agent has ever run in this session
    }

    const cutoff = Date.now() - FRESH_MS
    const fresh: Array<{ id: string; mtime: number }> = []
    for (const f of names) {
      const m = AGENT_FILE.exec(f)
      if (!m) continue // .meta.json and anything else
      const mtime = await stat(join(dir, f)).then(s => s.mtimeMs).catch(() => 0)
      if (mtime >= cutoff) fresh.push({ id: m[1]!, mtime })
    }
    // The whole point of doing this first: nothing fresh ⇒ never open the
    // transcript, which is the expensive half.
    if (fresh.length === 0) return 0

    const stops = await stopTimes(transcript)
    let n = 0
    for (const a of fresh) {
      const stop = stops.get(a.id)
      if (stop === undefined || a.mtime > stop + RESUME_SLACK_MS) n++
    }
    return n
  } catch {
    return 0
  }
}

/** The newest write (ms) to any sub-agent transcript of `botDir`'s live session; null = none.
 *  Activity for sleeping agents (commands/idle-sleep.ts): a sub-agent at work writes there. */
export async function newestSubagentMs(botDir: string, root = projectsRoot()): Promise<number | null> {
  try {
    const transcript = activeTranscript(botDir, root)
    if (!transcript) return null
    const dir = join(dirname(transcript), basename(transcript, '.jsonl'), 'subagents')
    let newest: number | null = null
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!AGENT_FILE.test(f)) continue
      const m = await stat(join(dir, f)).then(s => s.mtimeMs).catch(() => 0)
      if (m && (newest === null || m > newest)) newest = m
    }
    return newest
  } catch {
    return null
  }
}
