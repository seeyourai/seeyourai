// What is wrong with a bot, read from what the harness already keeps: the end of the
// watchdog's log, its channel give-up latch, and the bot's mail folders (failed/ = letters
// not delivered, inbox/ = letters waiting). Nothing is read whole: the log by its last 32 KB,
// the folders by name (a stat only for a dead letter whose name has no time). The summary is
// lib/bot/bot-trouble.ts.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { logSince } from '../lib/bot/bot-readiness.ts'
import { inputBoxTrouble, troubleOf, type BotTrouble } from '../lib/bot/bot-trouble.ts'
import { readNoBox } from '../lib/bot/no-input-box.ts'
import { readTail } from '../lib/claude/transcript.ts'
import { expandTilde } from '../lib/core/paths.ts'
import type { DeclaredBot } from './bot-lifecycle.ts'
import type { BotNow } from './bot-ready.ts'
import { resolveMailDir } from './mail.ts'
import { CHANNEL_ALERT_LATCH } from './watchdog.ts'

/** As much of the log as the readiness check reads. */
export const LOG_TAIL_BYTES = 32 * 1024
/** Dead letters looked at, newest names first: the folder is never cleaned. */
const DEAD_MAX = 2000

const mtime = (file: string): number | null => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return null
  }
}

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('.'))
  } catch {
    return []
  }
}

/** When each letter in failed/ arrived. A duplicate is not a lost letter (it was delivered once). */
export function deadLetterTimes(failedDir: string): number[] {
  const out: number[] = []
  for (const f of names(failedDir).filter(n => !n.endsWith('.dup.json')).sort().reverse().slice(0, DEAD_MAX)) {
    const named = /^(\d{12,})-/.exec(f)
    const ms = named ? Number(named[1]) : mtime(join(failedDir, f))
    if (ms !== null) out.push(ms)
  }
  return out
}

/** When the watchdog gave up restarting a channel: the time in its latch, else the latch's own. */
function gaveUpAt(stateDir: string): number | null {
  const file = join(stateDir, CHANNEL_ALERT_LATCH)
  try {
    const ms = Date.parse(readFileSync(file, 'utf8').trim())
    return Number.isFinite(ms) ? ms : mtime(file)
  } catch {
    return null
  }
}

/** What is wrong with it, or null when it is fine. `now` is its readiness, just read. */
export function botTrouble(bot: DeclaredBot, now: BotNow, o: { seeyouraiHome: string; nowMs?: number }): BotTrouble | null {
  const mail = join(resolveMailDir(o.seeyouraiHome), bot.name)
  if (now.state === 'ready') {
    // Ready, but held for no input box long enough that the owner was told (no-input-box.ts): say it here too.
    const held = readNoBox(join(bot.dir, '.watchdog'))
    return held?.toldAt !== undefined ? inputBoxTrouble(held, names(join(mail, 'inbox')).length) : null
  }
  const logFile = bot.raw.LOG_FILE ? expandTilde(bot.raw.LOG_FILE) : join(bot.dir, '.watchdog', 'harness.log')
  const sessionStartedMs = now.ageSec === null ? null : (o.nowMs ?? Date.now()) - now.ageSec * 1000
  const tail = readTail(logFile, LOG_TAIL_BYTES)?.text ?? ''
  return troubleOf({
    verdict: now,
    log: sessionStartedMs === null ? tail : logSince(tail, sessionStartedMs),
    sessionStartedMs,
    logWrittenMs: mtime(logFile),
    channelGaveUpMs: gaveUpAt(join(bot.dir, '.watchdog')),
    deadMailMs: deadLetterTimes(join(mail, 'failed')),
    waitingMail: names(join(mail, 'inbox')).length,
  })
}
