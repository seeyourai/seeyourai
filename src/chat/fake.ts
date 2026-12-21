// Chat, in memory: for a test of code that talks in a thread. tests/chat-door.test.ts holds it to the same promises as the real one.

import type { ChatMessage, Talk } from './index.ts'
import { replyAfter } from './wait.ts'

export function fakeChat(now: () => Date = () => new Date()): Talk {
  const threads = new Map<string, ChatMessage[]>()
  let n = 0
  const of = (id: string) => threads.get(id) ?? threads.set(id, []).get(id)!
  const put = (thread: string, m: ChatMessage) => { of(thread).push(m); return m }
  const line = (direction: 'in' | 'out', text: string): ChatMessage => ({ direction, text, ts: now().toISOString(), id: (++n).toString(16).padStart(8, '0') })
  const info = (id: string) => {
    const all = of(id)
    return { id, title: all.find(m => m.text.trim())?.text.trim() ?? '(empty)', lastTs: all.at(-1)?.ts ?? null, count: all.length }
  }
  const read: Talk['read'] = async (thread, limit = 500) => (limit ? (threads.get(thread) ?? []).slice(-limit) : [...(threads.get(thread) ?? [])])
  return {
    read,
    hear: async (thread, text) => put(thread, line('in', text)),
    say: async (thread, text) => put(thread, line('out', text)),
    async sayOnce(thread, id, text, at) { if (!of(thread).some(m => m.id === id)) put(thread, { id, ts: at, direction: 'out', text }) },
    async since(thread, id, before = 0) {
      const all = threads.get(thread) ?? []
      const i = all.findIndex(m => m.id === id)
      return i < 0 ? null : all.slice(Math.max(0, i - before))
    },
    find: async (thread, id) => (threads.get(thread) ?? []).find(m => m.id === id) ?? null,
    async answers(thread, { after, waitMs = 0, pollMs = 5 }) {
      const until = Date.now() + waitMs
      while (after && Date.now() < until && !replyAfter(await read(thread, 0), after)) await new Promise(r => setTimeout(r, pollMs))
      return read(thread)
    },
    threads: async () => [...threads.keys()].map(info).sort((a, b) => (b.lastTs ?? '').localeCompare(a.lastTs ?? '')),
    start: async id => info(id ?? (++n).toString(16).padStart(8, '0')),
  }
}
