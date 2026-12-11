// The daemon's look at every agent's Claude Code memory inbox (lib/bot/memory-inbox-review.ts), once a
// minute. A note is ready when it has been quiet for 2 minutes (that is the debounce: a note still being
// written is left alone); a note whose content was already mentioned never is again. One mail per agent
// per hour, up to 10 notes, from `claude-code-memory`, never carrying a body. Too many waiting, or an
// index that grew long, is one line to the owner and no more nudges until it is fine again.
//
// Everything outside the process is a parameter (the clock, the mail, the owner's line), so a test
// passes its own and nothing sleeps.

import { stat } from 'node:fs/promises'
import { botRefs, botsDirOf } from '../lib/bot/bot-roster.ts'
import { resolveOperator, resolveOperatorTransport } from '../lib/channels/operator.ts'
import { memoryInboxDir } from '../lib/bot/memory-inbox.ts'
import {
  indexLineCount, inboxFiles, MAX_INDEX_LINES, MAX_NOTES_PER_NUDGE, MAX_PENDING, NUDGE_EVERY_MS, nudgeMail, OWNER_NOTICE_EVERY_MS, QUIET_MS,
  readNotes, readState, RESUME_INDEX_LINES, RESUME_PENDING, reviewLog, writeState,
} from '../lib/bot/memory-inbox-review.ts'
import { messageBot, registerMailbox } from './mail.ts'
import { sendTelegram } from './notify.ts'

export const MEMORY_MAIL_FROM = 'claude-code-memory'

export interface MemoryInboxDeps {
  home: string
  botsDir?: string
  /** The agents to look at; default: every declared agent. */
  bots?: () => Promise<string[]>
  now?: () => number
  /** Mail the agent. Throws when it cannot be delivered. */
  send?: (bot: string, subject: string, body: string) => Promise<void>
  /** One line to the owner; false when no channel took it. */
  tellOwner?: (text: string) => Promise<boolean>
}

const realSend = (home: string, botsDir: string) => async (bot: string, subject: string, body: string): Promise<void> => {
  await registerMailbox(home, MEMORY_MAIL_FROM)
  await messageBot(home, botsDir, bot, body, { from: MEMORY_MAIL_FROM, subject })
}

const realTellOwner = (home: string, botsDir: string) => async (text: string): Promise<boolean> => {
  const to = resolveOperator({}, home)
  const via = resolveOperatorTransport('daemon', undefined, botsDir, home)
  return !!to.chatId && !!via && sendTelegram(via.token, to.chatId, text)
}

/** One pass over the agents. One agent's trouble never stops the others. Returns the agents mailed. */
export async function memoryInboxCheck(d: MemoryInboxDeps): Promise<string[]> {
  const botsDir = d.botsDir ?? botsDirOf(d.home)
  const now = (d.now ?? Date.now)()
  const send = d.send ?? realSend(d.home, botsDir)
  const tellOwner = d.tellOwner ?? realTellOwner(d.home, botsDir)
  const names = d.bots ? await d.bots() : (await botRefs({ botsDir, seeyouraiHome: d.home, includeDeclared: true })).map(r => r.name)
  const mailed: string[] = []
  for (const bot of names) {
    try {
      if (!(await stat(memoryInboxDir(d.home, bot)).then(s => s.isDirectory(), () => false))) continue
      if (await checkOne(d.home, bot, now, send, tellOwner)) mailed.push(bot)
    } catch (e) { await reviewLog(d.home, bot, `check failed: ${e instanceof Error ? e.message : String(e)}`) }
  }
  return mailed
}

async function checkOne(home: string, bot: string, now: number, send: (b: string, s: string, t: string) => Promise<void>, tellOwner: (t: string) => Promise<boolean>): Promise<boolean> {
  const state = readState(home, bot)
  const files = inboxFiles(home, bot)
  let changed = false

  // A name that is not a plain safe name is never read, mentioned in a mail or counted: it is logged once.
  const seen = new Set(state.skipped)
  for (const u of files.unsafe) if (!seen.has(u)) { seen.add(u); changed = true; await reviewLog(home, bot, `skipped a note with an unsafe file name (${JSON.stringify(u).slice(0, 120)})`) }
  if (changed) state.skipped = [...seen].slice(-200)

  const lines = indexLineCount(home, bot)
  const day = (last: number) => now - last >= OWNER_NOTICE_EVERY_MS
  if (lines > MAX_INDEX_LINES && !state.indexTold) {
    state.indexTold = true; changed = true
    if (day(state.indexToldMs)) {
      state.indexToldMs = now
      await tellOwner(`${bot}: Claude Code's memory index for this agent has ${lines} lines (over ${MAX_INDEX_LINES}). Notes are piling up unreviewed.`)
      await reviewLog(home, bot, `owner told: index has ${lines} lines`)
    }
  } else if (lines <= RESUME_INDEX_LINES && state.indexTold) { state.indexTold = false; changed = true }

  // Cheap while stopped: only the directory listing, no file opened.
  const count = files.names.length
  if (count > MAX_PENDING || (state.overflowTold && count > RESUME_PENDING)) {
    if (!state.overflowTold) {
      state.overflowTold = true; changed = true
      if (day(state.overflowToldMs)) {
        state.overflowToldMs = now
        await tellOwner(`${bot}: ${count}${files.truncated ? '+' : ''} Claude Code memory notes are waiting for review. Nudges to the agent are stopped until ${RESUME_PENDING} or fewer are left.`)
        await reviewLog(home, bot, `owner told: ${count} notes waiting; nudges stopped`)
      }
    }
    if (changed) writeState(home, bot, state)
    return false
  }
  if (state.overflowTold) { state.overflowTold = false; changed = true }

  const notes = readNotes(home, bot, files.names)
  // A note settled since is forgotten, so the same text saved again later is a new note.
  if (!files.truncated) {
    const keep = new Set(notes.map(n => n.hash))
    const pruned = state.nudged.filter(h => keep.has(h))
    if (pruned.length !== state.nudged.length) { state.nudged = pruned; changed = true }
  }

  let mailed = false
  const fresh = notes.filter(n => now - n.mtimeMs >= QUIET_MS && !state.nudged.includes(n.hash))
  if (fresh.length && now - state.lastNudgeMs >= NUDGE_EVERY_MS) {
    const batch = fresh.slice(0, MAX_NOTES_PER_NUDGE)
    const m = nudgeMail(batch)
    await send(bot, m.subject, m.body)
    state.nudged = [...state.nudged, ...batch.map(n => n.hash)].slice(-500)
    state.lastNudgeMs = now; changed = true; mailed = true
    for (const n of batch) await reviewLog(home, bot, `nudged ${n.file}${n.secret ? ` (looks like a secret: ${n.secret})` : ''}${n.huge ? ' (over 64 KB, not read)' : n.big ? ' (over 4 KB)' : ''}`)
  }
  if (changed) writeState(home, bot, state)
  return mailed
}
