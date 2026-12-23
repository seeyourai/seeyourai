// Searching every agent's chats at once: the same per-thread search (search-threads.ts), the hits of all
// of them merged newest first. No index: threads are read newest activity first, under a budget.

import { listThreads } from './store.ts'
import { type AgentHit, type EveryAgentResult, normalizeQuery, SEARCH_LIMIT } from './search.ts'
import { ALL_SEARCH_BYTES, ALL_SEARCH_MS, SearchCursorError, type SearchLook, searchThread, threadBytes } from './search-threads.ts'

/** A thread's place in the reading order: its newest message's time, its agent, its id. */
type Place = [ts: string, agent: string, thread: string]
/** `after`: the last hit given (null: none yet), which the next page goes on from. `read`: the last thread already read. */
type Cursor = { after: { place: Place; id: string } | null; read: Place }

/** Newer first; ties by agent, then thread. */
const order = (a: Place, b: Place): number =>
  a[0] !== b[0] ? (a[0] < b[0] ? 1 : -1) : a[1] !== b[1] ? (a[1] < b[1] ? -1 : 1) : a[2] !== b[2] ? (a[2] < b[2] ? -1 : 1) : 0

const isPlace = (v: unknown): v is Place => Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'string')
const encode = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url')
function decode(raw: string): Cursor {
  if (raw.length <= 1500) {
    try {
      const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>
      const a = c.after
      if (isPlace(c.read) && (a === null || (!!a && isPlace(a.place) && typeof a.id === 'string' && !!a.id))) return c as Cursor
    } catch { /* refused below */ }
  }
  throw new SearchCursorError()
}

/**
 * Messages that contain `q` in any thread of `agents` that `allow` lets through; a refused thread is
 * never read. The caller decides who may see what. A page holds the newest matches, at most `limit`.
 * When the byte or time budget ends before every thread is read, only the matches newer than the first
 * unread thread's last message are given (no unread thread can hold a newer one), and the next page
 * reads further. Threads already read for an earlier page cost no budget, so each page gets further.
 * Stops as soon as `signal` is aborted.
 */
export async function searchEveryAgent(
  home: string, agents: readonly string[],
  opts: {
    q?: string; limit?: number; cursor?: string; allow?: (agent: string, thread: string) => boolean
    look?: SearchLook; signal?: AbortSignal; budgetBytes?: number; budgetMs?: number; now?: () => number
  } = {},
): Promise<EveryAgentResult> {
  const q = normalizeQuery(opts.q)
  const limit = Math.min(SEARCH_LIMIT, Math.max(1, Math.floor(opts.limit ?? SEARCH_LIMIT) || SEARCH_LIMIT))
  const nothing: EveryAgentResult = { hits: [], more: false, cursor: null, searchedBack: null }
  if (!q) return nothing
  const cur = opts.cursor ? decode(opts.cursor) : null
  const now = opts.now ?? Date.now
  const deadline = now() + (opts.budgetMs ?? ALL_SEARCH_MS)
  const budget = opts.budgetBytes ?? ALL_SEARCH_BYTES
  // Lets other requests run between agents and between threads.
  const pause = () => new Promise<void>(done => setImmediate(done))

  const threads: { place: Place; title: string }[] = []
  for (const agent of agents) {
    await pause()
    if (opts.signal?.aborted) return nothing
    for (const t of await listThreads(home, agent)) {
      if (opts.allow && !opts.allow(agent, t.id)) continue
      threads.push({ place: [t.lastTs ?? '', agent, t.id], title: t.title })
    }
  }
  threads.sort((a, b) => order(a.place, b.place))

  const found: { hit: AgentHit; place: Place }[] = []
  let covered: Place | null = cur?.read ?? null
  let horizon: string | null = null // set when the budget ran out: the first unread thread's newest time
  let threadHasMore = false
  let read = 0
  let fresh = 0
  for (const { place, title } of threads) {
    const [, agent, id] = place
    await pause()
    if (opts.signal?.aborted) return nothing
    if (!cur || order(place, cur.read) > 0) {
      const size = threadBytes(home, agent, id)
      if (fresh > 0 && (read + size > budget || now() > deadline)) { horizon = place[0]; break }
      read += size
      fresh++
      covered = place
    }
    // The thread the last hit was in goes on after that hit; any other gives what comes after it in the order.
    const from = cur?.after ?? null
    const same = !!from && from.place[1] === agent && from.place[2] === id
    const r = await searchThread(home, agent, id, {
      q, limit, look: opts.look, signal: opts.signal,
      ...(!from ? {} : same ? { after: from.id } : { skip: (ts: string) => order([ts, agent, id], from.place) < 0 }),
    })
    if (r.more) threadHasMore = true
    for (const h of r.hits) found.push({ hit: { ...h, agent, thread: id, title }, place: [h.ts, agent, id] })
  }
  if (opts.signal?.aborted) return nothing

  // A stable sort: messages of one thread with the same time keep the file's order.
  found.sort((a, b) => order(a.place, b.place))
  const sure = horizon === null ? found : found.filter(f => f.hit.ts > horizon)
  const page = sure.slice(0, limit)
  const full = sure.length > limit
  const more = horizon !== null || full || threadHasMore
  if (!more) return { hits: page.map(f => f.hit), more, cursor: null, searchedBack: null }
  const last = page.at(-1)
  const next: Cursor = { after: last ? { place: last.place, id: last.hit.id } : cur?.after ?? null, read: covered! }
  return {
    hits: page.map(f => f.hit), more, cursor: encode(next),
    searchedBack: (horizon !== null && !full ? horizon : last?.hit.ts) || null,
  }
}
