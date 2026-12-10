// Telegram for an agent on typed delivery (a local model, docs/TELEGRAM.md#an-agent-on-a-local-model).
// The channel server (channels/telegram/typed.ts) types each allowed message into the session;
// this is the way back. When the turn ends without the model calling Telegram's `reply`, the
// reply-fallback hook (src/commands/reply-fallback.ts) sends the turn's final text with the Bot
// API, to the chat the turn was given a message from. A turn that holds messages from more than
// one origin sends no text at all (each sender is told to send again), so an answer never reaches
// a chat it was not meant for.
//
// Only a chat the channel's own access.json still allows is ever sent to: the same file and the
// same rules (allowlist, group policy) as the channel's inbound gate. Nothing here logs a token
// or a message text.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/atomic-write.ts'

/** The thread name of a Telegram chat in a turn's list of origins (a web thread id never has a colon). */
export const telegramThread = (chat: string): string => `telegram:${chat}`
/** The chat id of such a thread name, or null for any other. */
export const telegramChatOf = (thread: string): string | null => /^telegram:(-?\d{1,20})$/.exec(thread)?.[1] ?? null

/** What reaches Telegram: swapped by a test. */
export const telegramOut = {
  fetch: (url: string, init?: RequestInit): Promise<Response> => fetch(url, init),
  /** Where a warning goes (the hook points it at its log). */
  log: (_line: string): void => {},
}
let warnedRoot = false

const MAX = 4096
const DEFAULT_ROOT = 'https://api.telegram.org'

interface Access {
  allowFrom: string[]
  groups: Record<string, unknown>
  textChunkLimit?: number
  chunkMode?: 'length' | 'newline'
  replyToMode?: 'off' | 'first' | 'all'
}

function readAccess(stateDir: string): Access {
  try {
    const a = JSON.parse(readFileSync(join(stateDir, 'access.json'), 'utf8'))
    return {
      allowFrom: Array.isArray(a.allowFrom) ? a.allowFrom.map(String) : [],
      groups: a.groups && typeof a.groups === 'object' ? a.groups : {},
      textChunkLimit: a.textChunkLimit,
      chunkMode: a.chunkMode,
      replyToMode: a.replyToMode,
    }
  } catch {
    return { allowFrom: [], groups: {} }
  }
}

/** Is `chat` one the channel would still take messages from: a paired DM, or a group it has a policy for? */
export function chatAllowed(stateDir: string, chat: string): boolean {
  const a = readAccess(stateDir)
  return a.allowFrom.includes(chat) || Object.hasOwn(a.groups, chat)
}

/** Where the channel keeps its state, and the token it was given. */
export function telegramTarget(env: Record<string, string | undefined>): { token: string; stateDir: string; root: string } | null {
  const stateDir = env.TELEGRAM_STATE_DIR
  if (!stateDir) return null
  let token = env.TELEGRAM_BOT_TOKEN
  if (!token) {
    try {
      // Read as the channel reads it (channels/telegram/telegram.ts): line by line, ^(\w+)=(.*)$.
      for (const line of readFileSync(join(stateDir, '.env'), 'utf8').split('\n')) {
        const m = line.match(/^(\w+)=(.*)$/)
        if (m?.[1] === 'TELEGRAM_BOT_TOKEN') token = m[2]
      }
    } catch {
      // none
    }
  }
  if (!token) return null
  // TELEGRAM_API_ROOT is for tests: honoured only for a loopback http address, so the token can never be sent elsewhere.
  const override = env.TELEGRAM_API_ROOT
  const loopback = !!override && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(override)
  if (override && !loopback && !warnedRoot) {
    warnedRoot = true
    telegramOut.log('TELEGRAM_API_ROOT is set but ignored: only an http loopback address is used (the token is never sent elsewhere)')
  }
  const root = loopback ? override! : DEFAULT_ROOT
  return { token, stateDir, root: root.replace(/\/+$/, '') }
}

/** Same cut as the channel's reply tool: at the limit, or at a paragraph, line or space before it. */
export function chunkText(text: string, limit: number, mode: 'length' | 'newline'): string[] {
  if (text.length <= limit) return [text]
  const out: string[] = []
  let rest = text
  while (rest.length > limit) {
    let cut = limit
    if (mode === 'newline') {
      const para = rest.lastIndexOf('\n\n', limit)
      const line = rest.lastIndexOf('\n', limit)
      const space = rest.lastIndexOf(' ', limit)
      cut = para > limit / 2 ? para : line > limit / 2 ? line : space > 0 ? space : limit
    }
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n+/, '')
  }
  if (rest) out.push(rest)
  return out
}

export type SendResult = { ok: true } | { ok: false; reason: string }

/**
 * Send `text` to `chat` as plain text, in chunks, the first as a reply to `replyTo` (as the
 * channel's reply tool does, unless access.json says replyToMode off). Never throws.
 */
export async function sendToTelegramChat(env: Record<string, string | undefined>, chat: string, text: string, replyTo?: string): Promise<SendResult> {
  const t = telegramTarget(env)
  if (!t) return { ok: false, reason: 'this agent has no Telegram token or state folder' }
  if (!/^-?\d{1,20}$/.test(chat)) return { ok: false, reason: 'not a chat id' }
  if (!chatAllowed(t.stateDir, chat)) return { ok: false, reason: `chat ${chat} is not on the channel's access list` }
  const a = readAccess(t.stateDir)
  const limit = Math.max(1, Math.min(a.textChunkLimit ?? MAX, MAX))
  const chunks = chunkText(text, limit, a.chunkMode ?? 'length')
  const mode = a.replyToMode ?? 'first'
  const hide = (s: string) => s.split(t.token).join('…')
  for (let i = 0; i < chunks.length; i++) {
    const thread = replyTo && /^\d+$/.test(replyTo) && mode !== 'off' && (mode === 'all' || i === 0)
    try {
      const res = await telegramOut.fetch(`${t.root}/bot${t.token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: chunks[i], ...(thread ? { reply_parameters: { message_id: Number(replyTo) } } : {}) }),
        signal: AbortSignal.timeout(15_000),
      })
      const j = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null
      if (!j?.ok) return { ok: false, reason: hide(`Telegram said: ${j?.description ?? `HTTP ${res.status}`} (after ${i} of ${chunks.length} parts)`) }
    } catch (e) {
      return { ok: false, reason: hide(`could not reach Telegram: ${e instanceof Error ? e.message : String(e)}`) }
    }
  }
  return { ok: true }
}

// Which messages a chat was already told got no answer, so that a notice is sent once.
const toldFile = (dir: string) => join(dir, 'telegram-told.json')
const KEEP = 200

export function telegramTold(dir: string): string[] {
  try {
    const v = JSON.parse(readFileSync(toldFile(dir), 'utf8'))
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}
export const toldKey = (chat: string, id: string): string => `${chat}:${id}`
export function noteTelegramTold(dir: string, keys: readonly string[]): void {
  if (!keys.length) return
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const all = [...telegramTold(dir), ...keys.filter(k => !telegramTold(dir).includes(k))].slice(-KEEP)
  writeFileAtomicSync(toldFile(dir), JSON.stringify(all), { mode: 0o600 })
}
