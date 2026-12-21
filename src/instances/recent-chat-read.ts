// Reads the thread a clone is started from and makes its recent-chat file (workers/recent-chat.ts has the rules).

import { parseContextFrom, type RecentChat, recentChatSecret, recentChatText, selectRecentChat } from '../workers/index.ts'
import { RECENT_CHAT } from '../link/package-names.ts'
import { type ChatMessage, chatOf } from '../chat/index.ts'

/** What a start asks for: the thread (`web:<thread>`) and, optionally, how far back. */
export interface ContextSpec { from: string; messages?: number; minutes?: number }

/** The recent chat of the agent's thread, null when nothing in it is recent, or the reason it cannot be had. */
export async function loadRecentChat(home: string, agent: string, spec: ContextSpec, now: number): Promise<{ ok: true; chat: RecentChat | null; thread: string } | { ok: false; error: string }> {
  const from = parseContextFrom(spec.from)
  if (typeof from === 'string') return { ok: false, error: from }
  // Newest first, a page at a time, until the choice is settled: enough of the agent's real messages,
  // or one older than the window. A long thread is never read whole.
  const want = spec.messages ?? RECENT_CHAT.messages
  const since = now - (spec.minutes ?? RECENT_CHAT.minutes) * 60_000
  let all: ChatMessage[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await chatOf(home, agent).page(from.thread, { cursor, limit: 100 })
    all = [...page.messages, ...all]
    cursor = page.cursor
    const real = all.filter(m => !m.side && m.text.trim())
    const oldest = page.messages[0] ? Date.parse(page.messages[0].ts) : NaN
    if (!page.hasMore || !cursor || real.length >= want || (Number.isFinite(oldest) && oldest < since)) break
  }
  if (!all.length) return { ok: false, error: `${agent} has no chat thread '${from.thread}' (--context-from web:<thread>)` }
  const chosen = selectRecentChat(all, { now, ...(spec.messages ? { messages: spec.messages } : {}), ...(spec.minutes ? { minutes: spec.minutes } : {}) })
  const chat = recentChatText(chosen, { thread: from.thread })
  const secret = chat ? recentChatSecret(chat.text) : null
  if (secret) return { ok: false, error: secret }
  return { ok: true, chat, thread: from.thread }
}
