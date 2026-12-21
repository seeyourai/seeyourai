// The computers this install knows of, and the ones mail went to or came from: what the mail trust migration (migrations/004)
// trusts at once.

import { readdir } from 'node:fs/promises'
import type { MailHistory } from '../access/index.ts'
import { readKnownComputers } from '../lib/system/known-computers.ts'
import { gatherMail, readOutbound, resolveMailDir } from './store.ts'

const hostOf = (addr: unknown): string | null => {
  if (typeof addr !== 'string') return null
  const at = addr.lastIndexOf('@')
  return at > 0 ? addr.slice(at + 1) : null
}

/** The computers seen here and the ones mail went to or came from, as this install kept them. */
export async function mailHistory(home: string): Promise<MailHistory> {
  const known = readKnownComputers(home)
  const mailed = new Set<string>()
  for (const m of (await gatherMail(home, { limit: 0 })).messages) {
    // Mail marked unverified came from a computer nobody could name: it vouches for nothing.
    if (m.unverified) continue
    // Only the hop this daemon stamped when the mail crossed in names a computer. Every other
    // field (from, to, earlier hops) was written by a sender, so it counts for nothing here.
    const last = Array.isArray(m.received) ? m.received.at(-1) : undefined
    const h = last?.host
    if (typeof h === 'string' && h && last?.by === `daemon@${h}`) mailed.add(h)
  }
  // Mail this computer sent to another one: the outbox under sent/ is written only by this install.
  for (const bot of await readdir(resolveMailDir(home)).catch(() => [] as string[])) {
    for (const m of await readOutbound(home, bot).catch(() => [])) { const h = hostOf(m.to); if (h) mailed.add(h) }
  }
  return {
    seen: known.filter(c => !c.hidden).map(c => ({ name: c.name, ...(c.hostname ? { hostname: c.hostname } : {}), ip: c.ip })),
    mailed: [...mailed],
    hidden: known.filter(c => c.hidden).map(c => c.name),
  }
}
