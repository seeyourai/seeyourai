// Reads the thread a clone is started from and makes its recent-chat file (lib/jobs/recent-chat.ts has the rules).

import { parseContextFrom, recentChatSecret, recentChatText, selectRecentChat, type RecentChat } from '../lib/jobs/recent-chat.ts'
import { readThread } from './chat.ts'

/** What a start asks for: the thread (`web:<thread>`) and, optionally, how far back. */
export interface ContextSpec { from: string; messages?: number; minutes?: number }

/** The recent chat of the agent's thread, null when nothing in it is recent, or the reason it cannot be had. */
export async function loadRecentChat(home: string, agent: string, spec: ContextSpec, now: number): Promise<{ ok: true; chat: RecentChat | null; thread: string } | { ok: false; error: string }> {
  const from = parseContextFrom(spec.from)
  if (typeof from === 'string') return { ok: false, error: from }
  const all = await readThread(home, agent, from.thread, 0)
  if (!all.length) return { ok: false, error: `${agent} has no chat thread '${from.thread}' (--context-from web:<thread>)` }
  const chosen = selectRecentChat(all, { now, ...(spec.messages ? { messages: spec.messages } : {}), ...(spec.minutes ? { minutes: spec.minutes } : {}) })
  const chat = recentChatText(chosen, { thread: from.thread })
  const secret = chat ? recentChatSecret(chat.text) : null
  if (secret) return { ok: false, error: secret }
  return { ok: true, chat, thread: from.thread }
}
