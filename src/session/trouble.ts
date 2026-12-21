// What is wrong with a bot, read from what the harness already keeps: the end of the
// watchdog's log, its channel give-up latch, and the bot's mail folders (failed/ = letters
// not delivered, inbox/ = letters waiting). Nothing is read whole: the log by its last 32 KB,
// the folders by name (a stat only for a dead letter whose name has no time). The summary is
// session/trouble-words.ts.

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { logSince } from './readiness.ts'
import { inputBoxTrouble, troubleOf, type BotTrouble } from './trouble-words.ts'
import { readNoBox } from '../screen/index.ts'
import { readTail } from '../lib/core/transcript.ts'
import { expandTilde } from '../lib/core/paths.ts'
import type { DeclaredBot } from '../agents/index.ts'
import type { BotNow } from './ready.ts'
import { mailAt } from '../mail/index.ts'
import { CHANNEL_ALERT_LATCH } from '../channels/index.ts'

/** As much of the log as the readiness check reads. */
export const LOG_TAIL_BYTES = 32 * 1024
/** Dead letters looked at, newest names first: the folder is never cleaned. */

const mtime = (file: string): number | null => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return null
  }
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
  const mailbox = mailAt(o.seeyouraiHome).mailbox(bot.name)
  if (now.state === 'ready') {
    // Ready, but held for no input box long enough that the owner was told (no-input-box.ts): say it here too.
    const held = readNoBox(join(bot.dir, '.watchdog'))
    return held?.toldAt !== undefined ? inputBoxTrouble(held, mailbox.waiting()) : null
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
    deadMailMs: mailbox.failedAt(),
    waitingMail: mailbox.waiting(),
  })
}
