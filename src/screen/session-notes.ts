// What seeyourai notes about an agent's running session: whether it runs on a local model, and whether its messages are typed into it.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { endTurn, leaveTurn, looksRunningFile, ONE_AT_A_TIME } from './turn.ts'
import { unsentRestarted } from './unsent-record.ts'
import type { BotContext } from '../agents/index.ts'

/** The harness's own notes about a provider bot's session. */
export const providerStateDir = (seeyouraiHome: string, botName: string) => join(seeyouraiHome, 'providers', botName)
type Session = Pick<BotContext, 'provider' | 'seeyouraiHome' | 'botName'>
const runningFile = (c: Session) => join(providerStateDir(c.seeyouraiHome, c.botName), 'running')

const typedFile = (c: Session) => join(providerStateDir(c.seeyouraiHome, c.botName), 'typed')

/**
 * Note what the session about to start runs on, and whether its messages are typed into it
 * (src/channels/delivery.ts). An ordinary bot on channels only ever loses a note.
 */
export function noteRunning(c: Session, o: { typed?: boolean } = {}): void {
  const dir = providerStateDir(c.seeyouraiHome, c.botName)
  for (const f of ['running', 'inject.json', 'typed', 'mail-noticed']) rmSync(join(dir, f), { force: true })
  rmSync(looksRunningFile(dir), { force: true })
  unsentRestarted(dir)
  if (!c.provider) {
    endTurn(dir)
    if (!o.typed) return
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return writeFileSync(typedFile(c), '', { mode: 0o600 })
  }
  leaveTurn(dir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(runningFile(c), `${[c.provider.name, c.provider.model, ...(c.provider.replyFallback ? [ONE_AT_A_TIME] : [])].join(' ')}\n`, { mode: 0o600 })
  if (c.provider.looksRunningMs) writeFileSync(looksRunningFile(dir), `${c.provider.looksRunningMs}\n`, { mode: 0o600 })
}

/**
 * Must text be typed only at the input box? A provider bot runs with permission
 * prompts on, and typing into one answers it; a bot on typed delivery has its channel
 * servers typing into that box too. The .env alone can't say: it may have been changed
 * since the session started, and typed delivery can be the watchdog's own choice.
 */
export const typeWithCare = (c: Session): boolean => !!c.provider || existsSync(runningFile(c)) || existsSync(typedFile(c))
