// Mail for a bot on typed delivery (src/lib/channels/delivery.ts). Its mail channel pushes
// nothing (pull-only), and a peer's mail is never typed in: typed text carries the operator's
// authority, and a peer doesn't have it. So once a minute the tick types a note of the
// harness's own when new mail is waiting: how many, never who from or what it says. The bot
// reads it with its incoming_mail tool.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { providerStateDir, sessionConfigDir, typeWithCare } from '../lib/bot/provider.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { injectText, type InjectResult } from './inject.ts'

/** The newest inbox file the running session was told about. Removed at each launch (noteRunning). */
export const MAIL_NOTICED = 'mail-noticed'

export function mailNoticeText(waiting: number): string {
  return `[See Your AI] ${waiting === 1 ? '1 new mail is' : `${waiting} new mails are`} waiting. Read ${waiting === 1 ? 'it' : 'them'} with incoming_mail.`
}

function hasMailServer(botDir: string): boolean {
  try {
    return Boolean(JSON.parse(readFileSync(join(botDir, '.mcp.json'), 'utf8'))?.mcpServers?.mail)
  } catch {
    return false
  }
}

export interface MailNoticeDeps {
  running?: (session: string) => Promise<boolean>
  type?: (text: string) => Promise<InjectResult>
}

/** Returns what it did, for the tests. */
export async function typedMailNotice(ctx: BotContext, log: Logger, deps: MailNoticeDeps = {}): Promise<'typed' | 'none' | 'not-typed'> {
  if (!typeWithCare(ctx) || !hasMailServer(ctx.botDir)) return 'none'
  const inbox = join(ctx.botMailDir, ctx.botName, 'inbox')
  // `<ms>-<id>.json`: by name is by arrival.
  const waiting = (existsSync(inbox) ? readdirSync(inbox) : []).filter(f => f.endsWith('.json') && !f.startsWith('.')).sort()
  const dir = providerStateDir(ctx.seeyouraiHome, ctx.botName)
  const noticed = join(dir, MAIL_NOTICED)
  const told = existsSync(noticed) ? readFileSync(noticed, 'utf8').trim() : ''
  const newest = waiting.at(-1)
  if (!newest || newest <= told) return 'none'
  if (!(await (deps.running ?? hasSession)(ctx.tmuxSession))) return 'none'
  const text = mailNoticeText(waiting.length)
  const r = await (deps.type ?? (t => injectText(ctx.tmuxSession, t, dir, sessionConfigDir(ctx))))(text)
  if (!r.ok) {
    if (!r.wait) await log(`mail notice not typed (tried again next minute): ${r.reason}`)
    return 'not-typed'
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(noticed, `${newest}\n`, { mode: 0o600 })
  await log(`mail notice typed: ${waiting.length} waiting`)
  return 'typed'
}
