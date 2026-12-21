// Reaching the owner as one agent: an external command, the built-in Telegram sender
// (NOTIFY_CMD_INTERNAL_TELEGRAM), or nothing, as config.ts resolved NOTIFY_CMD.

import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { NOTIFY_CMD_INTERNAL_TELEGRAM, type BotContext } from '../agents/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { timestamp } from '../lib/core/log.ts'
import { resolveOperator, resolveOperatorTransport } from '../lib/core/operator.ts'
import { execCapture } from '../lib/core/proc.ts'

// PLAIN TEXT, no parse_mode: a message Telegram rejects for bad escaping is an alert that
// silently never arrives. Bare http:// URLs are still linked.
export async function sendTelegram(token: string, chatId: string, message: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ chat_id: chatId, text: message, disable_web_page_preview: 'true' }),
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok
  } catch {
    return false
  }
}

// Where a framework notification goes. The destination is config, NEVER an inbound message,
// and no agent, plugin or pane is involved: it must work when the agent is the broken thing.
// See lib/core/operator.ts.
export type NotifyTarget =
  | { kind: 'external'; cmd: string } // operator's own NOTIFY_CMD owns routing
  | { kind: 'telegram'; token: string; chatId: string } // operator channel: admin only
  | { kind: 'none' } // no Telegram transport at all — nothing to send
  | { kind: 'drop'; reason: string } // token present but misconfigured admin → fail loud, send nothing

export function notifyTarget(ctx: BotContext): NotifyTarget {
  if (ctx.notifyCmd && ctx.notifyCmd !== NOTIFY_CMD_INTERNAL_TELEGRAM) {
    return { kind: 'external', cmd: ctx.notifyCmd }
  }
  if (!ctx.telegramBotToken) return { kind: 'none' }
  if (!ctx.operatorChatId) {
    const why = resolveOperator(ctx.raw ?? {}, ctx.seeyouraiHome).problem ?? 'operator (admin) Telegram id unset'
    return { kind: 'drop', reason: why }
  }
  // Admin destination comes straight from config — never from a chat that
  // happened to message the bot.
  return { kind: 'telegram', token: ctx.telegramBotToken, chatId: ctx.operatorChatId }
}

// notifyTarget plus the relay: a bot with no token of its own sends through a token-holding
// bot on this computer. Nobody can reach the admin: a loud 'drop'.
export type NotifyPlan =
  | { kind: 'external'; cmd: string }
  | { kind: 'telegram'; token: string; chatId: string; via: string; relayed: boolean }
  | { kind: 'none' }
  | { kind: 'drop'; reason: string }

export function resolveNotify(ctx: BotContext): NotifyPlan {
  const base = notifyTarget(ctx)
  if (base.kind === 'external' || base.kind === 'drop') return base
  if (base.kind === 'telegram') return { ...base, via: ctx.botName, relayed: false }
  // base.kind === 'none' → this bot has no Telegram token. If an admin is
  // configured, relay through a token-holding bot rather than dropping.
  if (!ctx.operatorChatId) return { kind: 'none' } // no admin at all → nothing to reach
  const t = resolveOperatorTransport(ctx.botName, ctx.telegramBotToken, botsDirOf(ctx.seeyouraiHome), ctx.seeyouraiHome)
  if (!t) {
    return {
      kind: 'drop',
      reason:
        'no agent in the fleet holds a Telegram token — this fleet has NO operator alarm. ' +
        'Give any agent a TELEGRAM_BOT_TOKEN (or set OPERATOR_TRANSPORT_BOT in ~/.seeyourai/config).',
    }
  }
  return { kind: 'telegram', token: t.token, chatId: ctx.operatorChatId, via: t.via, relayed: t.relayed }
}

// True when the message was handed off (external command exited 0, or Telegram accepted it).
// auth-health-check retries on false.
export async function notify(ctx: BotContext, message: string): Promise<boolean> {
  if (!message) return false
  const plan = resolveNotify(ctx)
  switch (plan.kind) {
    case 'external':
      return (await execCapture([plan.cmd, message], { env: ctx.childEnv, timeoutMs: 15_000 })).code === 0
    case 'none':
      return false
    case 'drop':
      // NEVER fall back to a conversation/group chat. Drop it, loudly.
      await failLoud(ctx, `framework notification DROPPED (sent to no one): ${firstLine(message)} — reason: ${plan.reason}`)
      return false
    case 'telegram': {
      // Say which bot carried it; the message names the originating one.
      const out = plan.relayed ? `${message}\n(via ${plan.via})` : message
      const ok = await sendTelegram(plan.token, plan.chatId, out)
      if (!ok) {
        // The notifier itself failed — make THAT visible, but do NOT notify about
        // a failed notify (the recursion trap); log + stderr only.
        await failLoud(ctx, `framework notification FAILED to reach Telegram (operator ${plan.chatId}${plan.relayed ? ` via ${plan.via}` : ''}) — check bot token/network — message: ${firstLine(message)}`)
      }
      return ok
    }
  }
}

function firstLine(s: string): string {
  const line = String(s).split('\n')[0] ?? ''
  return line.length > 160 ? `${line.slice(0, 160)}…` : line
}

// To the bot's log AND stderr. Never through notify(), which just failed.
async function failLoud(ctx: BotContext, msg: string): Promise<void> {
  const line = `${timestamp()} notify: ${msg}`
  process.stderr.write(`${line}\n`)
  try {
    await mkdir(dirname(ctx.logFile), { recursive: true })
    await appendFile(ctx.logFile, `${line}\n`)
  } catch {
    // stderr already carried it
  }
}
