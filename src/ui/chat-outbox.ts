// Queued offline messages, kept per bot and thread in localStorage so a reload keeps them.
// Pure over an injected KV (the page passes deviceKV from chat-seen.ts). Only text-only messages
// (including messages whose attachments are already uploaded) are persisted: un-uploaded File
// objects cannot survive a reload and keep their draft in the composer if upload fails.

import type { KV } from '../../packages/talk-sdk/src/browser/prefs.ts'
import type { Pending } from './chat-status.ts'

export interface QueuedMessage {
  cid: string
  text: string
  at: number
  before: string[]
  replyTo?: string
}

export const outboxKey = (bot: string, thread: string): string =>
  `sya:chat-outbox:${encodeURIComponent(bot)}:${encodeURIComponent(thread)}`

const isQueued = (x: unknown): x is QueuedMessage => {
  if (!x || typeof x !== 'object') return false
  const q = x as Partial<QueuedMessage>
  return typeof q.cid === 'string'
    && !!q.cid
    && typeof q.text === 'string'
    && typeof q.at === 'number'
    && Number.isFinite(q.at)
    && Array.isArray(q.before)
    && q.before.every(b => typeof b === 'string')
    && (q.replyTo === undefined || typeof q.replyTo === 'string')
}

/** Read queued messages for `(bot, thread)` in FIFO order, as `'waiting'` Pending items. */
export function readOutbox(kv: KV, bot: string, thread: string): Pending[] {
  if (!bot || !thread) return []
  try {
    const raw = kv.get(outboxKey(bot, thread))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isQueued).map(q => ({
      cid: q.cid,
      text: q.text,
      files: 0,
      state: 'waiting' as const,
      at: q.at,
      before: q.before,
      ...(q.replyTo ? { replyTo: q.replyTo } : {}),
    }))
  } catch {
    return []
  }
}

/** Persist `'waiting'` (and queueable) items for `(bot, thread)` in order. */
export function writeOutbox(kv: KV, bot: string, thread: string, list: readonly Pending[]): void {
  if (!bot || !thread) return
  const queued: QueuedMessage[] = list
    .filter(p => p.state === 'waiting' && p.files === 0)
    .map(p => ({
      cid: p.cid,
      text: p.text,
      at: p.at,
      before: [...p.before],
      ...(p.replyTo ? { replyTo: p.replyTo } : {}),
    }))
  kv.set(outboxKey(bot, thread), queued.length ? JSON.stringify(queued) : '')
}
