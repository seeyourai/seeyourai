// WHERE an outside app says a message was written: the app (for example a chat app that
// relays to an agent), the kind of place (a direct message, a channel, a reply in a
// thread, a voice call) and which conversation it belongs to. The app that posts the
// message CLAIMS this; nothing checks it. It is not who sent the message and it never
// decides who may do what: that is `sender.ts` (device, via, auth), worked out by the
// server from the request and never read from a body. Nothing here can set those.
//
// One conversation = one thread: the thread id is made from the app and the conversation
// (`sourceThreadId`), so the same conversation always lands in the same thread.
//
// Not specific to any one app: `app` is a short name the poster chooses.

import { createHash } from 'node:crypto'

/** The kinds of place a message can be written in: a closed set. */
export const SOURCE_PLACES = ['dm', 'channel', 'thread', 'call'] as const
export type SourcePlace = (typeof SOURCE_PLACES)[number]

export interface MessageSource {
  /** Short lowercase name of the app: "chatapp". */
  app: string
  place: SourcePlace
  /** The app's own id for the conversation. Opaque: only compared and hashed, never interpreted. */
  conversation: string
  /** A human name for the conversation ("general"); a hint for display. */
  label?: string
}

export const APP_RE = /^[a-z][a-z0-9-]{0,23}$/
export const CONVERSATION_MAX = 128
export const LABEL_MAX = 80
/** Printable, no spaces or quotes: safe in an envelope attribute as is. */
export const CONVERSATION_RE = /^[A-Za-z0-9._:@/=+!~-]+$/

export class SourceError extends Error {}

function cleanLabel(v: string): string | undefined {
  const s = v.normalize('NFKC').replace(/[^\p{L}\p{N} .,·()'+/_#-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX).trim()
  return s || undefined
}

/**
 * The source, cleaned. Absent (undefined or null) = no source. Present but wrong in any way
 * (not an object, an unknown place, an odd or oversize app or conversation, extra keys) throws
 * a SourceError: a poster that sends one wants it kept, so a bad one is told so, not dropped.
 * The label is only a hint, so it is cleaned and shortened rather than refused.
 */
export function parseSource(v: unknown): MessageSource | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object' || Array.isArray(v)) throw new SourceError('source must be an object { app, place, conversation, label? }')
  const o = v as Record<string, unknown>
  for (const k of Object.keys(o)) if (!['app', 'place', 'conversation', 'label'].includes(k)) throw new SourceError(`source has no field '${k.slice(0, 20)}'`)
  if (typeof o.app !== 'string' || !APP_RE.test(o.app)) throw new SourceError('source.app must be a short lowercase name (letters, digits, hyphen; at most 24)')
  if (typeof o.place !== 'string' || !(SOURCE_PLACES as readonly string[]).includes(o.place)) throw new SourceError(`source.place must be one of ${SOURCE_PLACES.join(', ')}`)
  if (typeof o.conversation !== 'string' || o.conversation.length === 0 || o.conversation.length > CONVERSATION_MAX || !CONVERSATION_RE.test(o.conversation)) {
    throw new SourceError(`source.conversation must be 1 to ${CONVERSATION_MAX} characters: letters, digits and . _ : @ / = + ! ~ -`)
  }
  if (o.label !== undefined && typeof o.label !== 'string') throw new SourceError('source.label must be text')
  const label = typeof o.label === 'string' ? cleanLabel(o.label) : undefined
  return { app: o.app, place: o.place as SourcePlace, conversation: o.conversation, ...(label ? { label } : {}) }
}

/** Re-clean a stored line's source; anything wrong is dropped (never throws). */
export function readSource(v: unknown): MessageSource | undefined {
  try { return parseSource(v) } catch { return undefined }
}

/** The thread one conversation lives in: stable, one per (app, conversation), a valid thread id. */
export function sourceThreadId(s: Pick<MessageSource, 'app' | 'conversation'>): string {
  return `${s.app}-${createHash('sha256').update(`${s.app}\n${s.conversation}`).digest('hex').slice(0, 16)}`
}

/** The envelope attributes. Named `source_*`, apart from the server-derived device/via/auth. */
export function sourceMeta(s: MessageSource | undefined): Record<string, string> {
  return s ? { source_app: s.app, source_place: s.place, source_conversation: s.conversation, ...(s.label ? { source_label: s.label } : {}) } : {}
}
