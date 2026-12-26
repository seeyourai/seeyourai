// The member's messenger: what a device approved for a person shows (docs/WHO-CAN-TALK.md#people).
// Pure, so tests read it without a DOM. A member has no sidebar and no pages: only `/` and `/m/<agent>`, drawn from
// GET /api/me, the one list of agents the server gives a member.

import { stripMarkdown } from '../lib/core/plain-words.ts'
import type { MeInfo } from './api.ts'

export type MemberAgent = MeInfo['agents'][number]

/** The shell marker the server puts in the page for a member (static-routes.ts `nextShell()`): read before anything is drawn. */
export const SHELL_META = 'sya-shell'
export const SHELL_MESSENGER = 'messenger'

/** True when the page was served as the messenger shell. `content` is the meta tag's content, or null/undefined when there is none. */
export const isMessengerShell = (content: string | null | undefined): boolean => content === SHELL_MESSENGER

/** The address of one agent's chat. */
export const chatHref = (agent: string): string => `/m/${encodeURIComponent(agent)}`

/** Where "home" is: the chat itself for one agent, the list for several. */
export const homeHref = (agents: readonly Pick<MemberAgent, 'name'>[]): string => (agents.length === 1 ? chatHref(agents[0]!.name) : '/')

export type MessengerRoute =
  /** No agent yet: say so, and nothing else. */
  | { kind: 'none' }
  | { kind: 'list' }
  | { kind: 'chat'; agent: MemberAgent }
  /** Any other address: replace it with `to`. */
  | { kind: 'redirect'; to: string }

/** What an address shows. Only `/` and `/m/<agent>` exist; every other address is replaced, as is an agent that is not the person's. */
export function messengerRoute(pathname: string, agents: readonly MemberAgent[]): MessengerRoute {
  const path = (pathname.split('#')[0] ?? '').split('?')[0] || '/'
  if (agents.length === 0) return path === '/' ? { kind: 'none' } : { kind: 'redirect', to: '/' }
  const chat = /^\/m\/([^/]+)\/?$/.exec(path)
  if (chat) {
    let name: string
    try { name = decodeURIComponent(chat[1]!) } catch { return { kind: 'redirect', to: homeHref(agents) } }
    const agent = agents.find(a => a.name === name)
    return agent ? { kind: 'chat', agent } : { kind: 'redirect', to: homeHref(agents) }
  }
  if (/^\/+$/.test(path)) return agents.length === 1 ? { kind: 'chat', agent: agents[0]! } : { kind: 'list' }
  return { kind: 'redirect', to: homeHref(agents) }
}

/** The back arrow shows only when there is a list to go back to. */
export const hasList = (agents: readonly unknown[]): boolean => agents.length > 1

/** A list row's second line: the last message, one line of plain words. */
export function previewLine(text: string | undefined, direction: 'in' | 'out' | undefined, max = 90): string {
  if (!text) return 'No messages yet'
  const flat = (direction === 'out' ? stripMarkdown(text) : text).replace(/\s+/g, ' ').trim()
  const cut = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
  return direction === 'in' ? `You: ${cut}` : cut
}

/** An unread dot: the agent spoke last, after the time this device last saw the chat. */
export function isUnread(last: { direction: 'in' | 'out'; ts: string } | undefined, seenAt: string | undefined): boolean {
  if (!last || last.direction !== 'out') return false
  const t = Date.parse(last.ts)
  if (!Number.isFinite(t)) return false
  return t > (Date.parse(seenAt ?? '') || 0)
}

/** This device's own record of when each chat was last seen, by agent. */
export const MESSENGER_SEEN_KEY = 'sya:messenger-seen'

export interface SeenStore { get(k: string): string | null; set(k: string, v: string): void }

export function readSeenAt(kv: SeenStore): Record<string, string> {
  try {
    const v = JSON.parse(kv.get(MESSENGER_SEEN_KEY) ?? '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'string')) as Record<string, string>
  } catch { return {} }
}

/** The marks with what the person read on another device, wherever that is later. */
export function seenAnywhere(seen: Readonly<Record<string, string>>, agents: readonly { name: string; read?: { ts: string } }[]): Record<string, string> {
  const out = { ...seen }
  for (const a of agents) if (a.read && (Date.parse(a.read.ts) || 0) > (Date.parse(out[a.name] ?? '') || 0)) out[a.name] = a.read.ts
  return out
}

/** Mark an agent's chat seen up to `ts`; never moves back. */
export function markSeenAt(kv: SeenStore, agent: string, ts: string): void {
  const seen = readSeenAt(kv)
  if ((Date.parse(ts) || 0) <= (Date.parse(seen[agent] ?? '') || 0)) return
  kv.set(MESSENGER_SEEN_KEY, JSON.stringify({ ...seen, [agent]: ts }))
}

/** What the page says while it does not know yet, and when it is not allowed. */
export const MESSENGER_WORDS = {
  loading: 'Loading…',
  noAgents: 'No one to talk with yet. Ask the person who set this up to add an agent for you.',
  loadFailed: 'Could not load your chats. Try again in a moment.',
  signOut: 'Sign out',
  notifications: 'Notifications',
} as const
