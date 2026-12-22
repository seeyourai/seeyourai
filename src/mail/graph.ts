// Mail graph — who talks to whom, and how much. Reads the mailboxes through
// gatherMail (src/mail/store.ts: BOT_MAIL_DIR, else <home>/mail) and rolls them up into nodes + weighted edges for a visual graph, plus a recent
// timeline. Sending a message from the web reuses messageBot() (src/commands/
// mail.ts) — the exact same write-then-rename delivery the CLI/bots use.

import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { oneLine } from '../lib/core/one-line.ts'
import { bodyOf, gatherMail, MAIL_WINDOW_MS } from './store.ts'

export interface MailEdge {
  from: string
  to: string
  count: number
  lastTs: string | null
}
export interface MailRecent {
  from: string
  to: string
  text: string
  ts: string
  conversationId: string
  pending: boolean // still in a recipient's inbox (not yet processed)
}
export interface MailGraph {
  generatedAt: string
  nodes: string[]
  edges: MailEdge[]
  recent: MailRecent[] // newest first
  totals: { messages: number; pairs: number }
}

/** Who talks to whom, from gatherMail's snapshot (so the same mail dir, dedupe and records). */
export async function gatherMailGraph(seeyouraiHome: string = defaultHarnessHome(), hidden?: (name: string) => boolean): Promise<MailGraph> {
  const now = new Date()
  const { messages } = await gatherMail(seeyouraiHome, { limit: 0, windowMs: MAIL_WINDOW_MS, ...(hidden ? { hidden } : {}) })

  const nodes = new Set<string>()
  const edges = new Map<string, MailEdge>() // key: from\x00to
  const recent: MailRecent[] = []

  for (const rec of messages) {
    if (!rec.from || !rec.to || !rec.ts) continue
    nodes.add(rec.from)
    nodes.add(rec.to)
    const key = `${rec.from}\0${rec.to}`
    const e = edges.get(key) ?? { from: rec.from, to: rec.to, count: 0, lastTs: null }
    e.count++
    if (!e.lastTs || rec.ts > e.lastTs) e.lastTs = rec.ts
    edges.set(key, e)
    recent.push({
      from: rec.from,
      to: rec.to,
      text: oneLine(bodyOf(rec), 160),
      ts: rec.ts,
      conversationId: rec.conversation_id ?? '',
      pending: rec.state === 'pending',
    })
  }

  recent.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
  return {
    generatedAt: now.toISOString(),
    nodes: [...nodes].sort(),
    edges: [...edges.values()].sort((a, b) => b.count - a.count),
    recent: recent.slice(0, 100),
    totals: { messages: recent.length, pairs: edges.size },
  }
}
