// A small per-agent log of the Telegram messages our own telegram channel (channels/telegram)
// let through, for the Chat timeline of an agent that is NOT on Claude Code (Antigravity, Grok
// Build, Codex). For a Claude Code agent the timeline reads the same things off its transcript
// (lib/claude/channel-activity.ts); these tools have no such transcript, so the server itself notes
// them: each allowed inbound message, and each reply, edit and reaction it sends.
//
// One append-only JSONL file in the channel's state folder (never in the agent's git folder):
// `<state dir>/chat-log.jsonl`. A line is `{ts, dir, chat, id?, name?, own_words?, text, files?}`. No token and
// nothing from a sender the gate refused is ever written. The file is cut when it grows past
// MAX_LOG_BYTES (the newest half is kept), and the reader only looks at its tail.

import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync, readSync, fstatSync } from 'node:fs'
import { join } from 'node:path'
import type { ChannelItem } from '../lib/claude/channel-activity.ts'
import { MAX_TEXT, resolveTelegramPeople } from '../lib/claude/channel-activity.ts'

export const TELEGRAM_LOG_FILE = 'chat-log.jsonl'
export const MAX_LOG_BYTES = 2 * 1024 * 1024
const READ_TAIL_BYTES = 1024 * 1024

export interface TelegramLogLine {
  /** ISO. */
  ts: string
  dir: 'in' | 'out'
  chat: string
  /** The Telegram message id, when there is one. */
  id?: number
  /** in: who wrote (their username). */
  name?: string
  /** in: did they write the text themselves (channels/telegram ownWordsMark)? Absent: from before this was kept. */
  own_words?: 'yes' | 'no'
  text: string
  /** Absolute paths of the files attached to the message. */
  files?: string[]
  /** out: what kind of send this was. */
  kind?: 'reply' | 'edit' | 'react'
}

export const telegramLogPath = (stateDir: string): string => join(stateDir, TELEGRAM_LOG_FILE)

/** Appends one line; never throws (a log must not be in the way of a message). */
export function logTelegramLine(stateDir: string, line: TelegramLogLine): void {
  try {
    const path = telegramLogPath(stateDir)
    mkdirSync(stateDir, { recursive: true })
    try {
      if (statSync(path).size > MAX_LOG_BYTES) {
        const keep = readFileSync(path).subarray(-Math.floor(MAX_LOG_BYTES / 2))
        const nl = keep.indexOf(0x0a)
        writeFileSync(path, nl < 0 ? '' : keep.subarray(nl + 1), { mode: 0o600 })
      }
    } catch { /* no file yet */ }
    appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
  } catch { /* logged nowhere: a failed note is not a failed message */ }
}

function tail(path: string, bytes: number): { text: string; cut: boolean } | null {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const size = fstatSync(fd).size
    const start = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - start)
    readSync(fd, buf, 0, buf.length, start)
    return { text: buf.toString('utf8'), cut: start > 0 }
  } finally {
    closeSync(fd)
  }
}

/** The newest `limit` Telegram items in an agent's log, oldest first, in the shape the timeline takes. */
export function readTelegramLog(stateDir: string, o: { limit?: number; operatorChatId?: string } = {}): ChannelItem[] {
  const t = tail(telegramLogPath(stateDir), READ_TAIL_BYTES)
  if (!t) return []
  const lines = t.text.split('\n')
  if (t.cut) lines.shift()
  const items: ChannelItem[] = []
  lines.forEach((raw, n) => {
    if (!raw) return
    let l: Partial<TelegramLogLine>
    try {
      l = JSON.parse(raw)
    } catch {
      return
    }
    if (!l || (l.dir !== 'in' && l.dir !== 'out') || typeof l.chat !== 'string' || typeof l.ts !== 'string' || Number.isNaN(Date.parse(l.ts))) return
    const text = typeof l.text === 'string' ? l.text : ''
    const paths = Array.isArray(l.files) ? l.files.filter((f): f is string => typeof f === 'string' && f.startsWith('/') && f.length < 4096) : []
    const label = l.kind === 'edit' ? '(edited) ' : l.kind === 'react' ? 'reacted ' : ''
    const body = `${label}${text}`
    items.push({
      key: `tglog ${l.ts} ${l.dir} ${l.id ?? ''} ${l.kind ?? ''} ${n}`,
      ts: new Date(l.ts).toISOString(),
      source: 'telegram',
      direction: l.dir,
      chat: l.chat,
      ...(l.dir === 'in' && l.name ? { from: l.name } : {}),
      text: body.length > MAX_TEXT ? `${body.slice(0, MAX_TEXT)}\n[… ${body.length - MAX_TEXT} more characters not shown]` : body,
      ...(paths.length ? { files: paths.map(p => p.split('/').pop()!), paths } : {}),
    })
  })
  items.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  return resolveTelegramPeople(items.slice(-Math.max(1, o.limit ?? 100)), o.operatorChatId)
}
