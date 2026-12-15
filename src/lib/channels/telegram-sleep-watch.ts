// Telegram for a SLEEPING agent. docs/design/sleeping-agents.md, docs/TELEGRAM.md.
//
// An agent on seeyourai's own Telegram channel (`server:telegram`) polls Telegram from inside its
// session. While it sleeps there is no session, so the service (daemon) watches for it:
//
//   - only for an agent whose state is `asleep`, and only one poller per token: agents that share
//     a token are watched together, and not at all while any of them is awake (its own channel
//     polls then). Cross-process, the machine-wide token lock (channels/telegram/poller-lock.ts)
//     is held for the length of each poll, so the daemon never overlaps a channel server (409).
//   - the watch is a Telegram LONG poll (getUpdates timeout=25), so a sleeping agent costs about 2-3
//     calls a minute, not 20. While it is open the lock is held, so every ~1 s the watcher checks
//     that every agent in the group is still `asleep` with no wake request; if not it aborts the
//     request, releases the lock and returns `skipped`/`awake` (an aborted poll confirms nothing),
//     and the agent's own channel can poll. stop() aborts an open poll too.
//   - getUpdates WITHOUT confirming a message the agent may receive. Telegram keeps an unconfirmed
//     update for 24 h and hands it out again, in order, to the next getUpdates: the agent's channel
//     reads the held messages itself once it has started. Nothing is copied or stored here, so a
//     message cannot be lost or delivered twice, and the channel's own gate (pairing, groups,
//     access.json) still decides what the agent sees.
//   - the first update from a sender the agent's access.json lets in asks the agent to wake
//     (requestWake: the same request `seeyourai agent wake` writes), once. Updates from anyone
//     else are confirmed (dropped, as the channel drops them) and never wake it. A stranger who
//     asks for a pairing code gets none while the agent sleeps.
//   - a 409 Conflict (someone else polls this token) is reported once per streak and retried.
//
// The token is never logged or returned.

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { releaseTokenLock, realProbe, tokenLockPath, tryTokenLock, type ProcessProbe } from '../../../channels/telegram/poller-lock.ts'
import { telegramGetMe, type FetchLike } from './telegram-bot-api.ts'

export interface WatchAgent {
  name: string
  botDir: string
  token: string
  /** Where its access.json is (TELEGRAM_STATE_DIR). */
  stateDir: string
}

export interface AccessView {
  dmPolicy: string
  allowFrom: string[]
  groups: Record<string, { requireMention?: boolean; allowFrom?: string[] }>
  mentionPatterns?: string[]
}

interface Update {
  update_id: number
  message?: {
    from?: { id: number }
    chat?: { id: number; type?: string }
    text?: string
    caption?: string
    entities?: { type: string; offset: number; length: number; user?: { is_bot?: boolean; username?: string } }[]
    caption_entities?: { type: string; offset: number; length: number; user?: { is_bot?: boolean; username?: string } }[]
  }
}

/** Would the channel deliver this update to the agent (it is not dropped, not a pairing request)? Pure. */
export function mayWake(access: AccessView, u: Update, botUsername: string): boolean {
  const m = u.message
  if (!m?.from || !m.chat) return false
  if (access.dmPolicy === 'disabled') return false
  const sender = String(m.from.id)
  if (m.chat.type === 'private') return access.allowFrom.map(String).includes(sender)
  if (m.chat.type === 'group' || m.chat.type === 'supergroup') {
    const policy = access.groups[String(m.chat.id)]
    if (!policy) return false
    const from = (policy.allowFrom ?? []).map(String)
    if (from.length > 0 && !from.includes(sender)) return false
    if (policy.requireMention ?? true) {
      const text = m.text ?? m.caption ?? ''
      const hit = (m.entities ?? m.caption_entities ?? []).some(e =>
        (e.type === 'mention' && text.slice(e.offset, e.offset + e.length).toLowerCase() === `@${botUsername}`.toLowerCase()) ||
        (e.type === 'text_mention' && e.user?.is_bot && e.user.username === botUsername))
      const pattern = (access.mentionPatterns ?? []).some(p => { try { return new RegExp(p, 'i').test(text) } catch { return false } })
      if (!hit && !pattern) return false
    }
    return true
  }
  return false
}

export interface SleepWatchDeps {
  agents: () => Promise<WatchAgent[]>
  sleepState: (botDir: string) => string
  hasWakeRequest: (botDir: string) => boolean
  requestWake: (botDir: string, why: string) => void
  readAccess: (stateDir: string) => Promise<AccessView>
  fetch?: FetchLike
  lockDir: string
  pid?: number
  probe?: ProcessProbe
  now?: () => number
  log?: (line: string) => void
  /** How often an open long poll checks that the agents still need watching (ms). Default 1000. */
  checkMs?: number
  /** Long-poll seconds Telegram holds the request open. Default 25. */
  pollSeconds?: number
}

export type WatchOutcome =
  | { token: string; kind: 'skipped'; why: 'awake' | 'busy' | 'locked' }
  | { token: string; kind: 'idle'; dropped: number }
  | { token: string; kind: 'woke'; agents: string[]; dropped: number }
  | { token: string; kind: 'held'; agents: string[] }
  | { token: string; kind: 'conflict'; first: boolean }
  | { token: string; kind: 'error'; message: string }

/** `token` in an outcome is a short hash of it, never the token. */
const tokenId = (t: string): string => createHash('sha256').update(t).digest('hex').slice(0, 8)

export function createTelegramSleepWatch(d: SleepWatchDeps) {
  const log = d.log ?? (() => {})
  const pid = d.pid ?? process.pid
  const f: FetchLike = d.fetch ?? fetch
  const polling = new Set<string>()
  const conflicts = new Map<string, number>()
  const names = new Map<string, string>()

  const open = new Set<AbortController>()
  const pollSeconds = d.pollSeconds ?? 25

  async function call(token: string, query: string, signal: AbortSignal = AbortSignal.timeout(10_000)): Promise<{ status: number; body: { ok?: boolean; result?: Update[]; description?: string } | null }> {
    const res = await f(`https://api.telegram.org/bot${token}/getUpdates?${query}`, { signal })
    return { status: res.status, body: (await res.json().catch(() => null)) as { ok?: boolean; result?: Update[]; description?: string } | null }
  }

  async function pollGroup(token: string, group: WatchAgent[]): Promise<WatchOutcome> {
    const id = tokenId(token)
    const lock = tokenLockPath(d.lockDir, token)
    if (!tryTokenLock(lock, { pid, since: (d.now ?? Date.now)() }, d.probe ?? realProbe).ok) return { token: id, kind: 'skipped', why: 'locked' }
    try {
      let username = names.get(token)
      if (username === undefined) {
        const me = await telegramGetMe(token, { fetch: f })
        if (me.ok) { username = me.username; names.set(token, username) }
      }
      // The long poll: aborted as soon as the group no longer needs watching (or the daemon stops).
      const ctl = new AbortController()
      open.add(ctl)
      let aborted = false
      const stopEarly = (): void => { aborted = true; ctl.abort() }
      const needed = (): boolean => group.every(a => d.sleepState(a.botDir) === 'asleep' && !d.hasWakeRequest(a.botDir))
      const timer = setInterval(() => { if (!needed()) stopEarly() }, d.checkMs ?? 1000)
      let r: Awaited<ReturnType<typeof call>>
      try {
        r = await call(token, `timeout=${pollSeconds}&limit=100`, AbortSignal.any([ctl.signal, AbortSignal.timeout((pollSeconds + 10) * 1000)]))
      } catch (e) {
        if (aborted || ctl.signal.aborted) return { token: id, kind: 'skipped', why: 'awake' }
        throw e
      } finally {
        clearInterval(timer)
        open.delete(ctl)
      }
      if (aborted || ctl.signal.aborted) return { token: id, kind: 'skipped', why: 'awake' }
      if (r.status === 409) {
        const n = (conflicts.get(token) ?? 0) + 1
        conflicts.set(token, n)
        if (n === 1) log(`telegram sleep watch: 409 Conflict for the token ${id}: another process is polling it, so ${group.map(a => a.name).join(', ')} may not hear Telegram while asleep. Retrying.`)
        return { token: id, kind: 'conflict', first: n === 1 }
      }
      if (!r.body?.ok || !Array.isArray(r.body.result)) return { token: id, kind: 'error', message: `Telegram said: ${(r.body?.description ?? `HTTP ${r.status}`).split(token).join('…')}` }
      if (conflicts.delete(token)) log(`telegram sleep watch: the other poller for token ${id} is gone; watching again.`)
      const updates = r.body.result
      const access = new Map<string, AccessView>()
      for (const a of group) access.set(a.name, await d.readAccess(a.stateDir))
      for (const u of updates) {
        const who = group.filter(a => mayWake(access.get(a.name)!, u, username ?? ''))
        if (!who.length) continue
        // Everything BEFORE this update is dropped (confirmed); this one and later stay at Telegram.
        if (u.update_id > updates[0]!.update_id) await call(token, `offset=${u.update_id}&limit=1&timeout=0`)
        const fresh = who.filter(a => !d.hasWakeRequest(a.botDir))
        for (const a of fresh) d.requestWake(a.botDir, 'a Telegram message came in')
        const dropped = updates.filter(x => x.update_id < u.update_id).length
        return fresh.length ? { token: id, kind: 'woke', agents: fresh.map(a => a.name), dropped } : { token: id, kind: 'held', agents: who.map(a => a.name) }
      }
      if (updates.length) await call(token, `offset=${updates[updates.length - 1]!.update_id + 1}&limit=1&timeout=0`)
      return { token: id, kind: 'idle', dropped: updates.length }
    } catch (e) {
      return { token: id, kind: 'error', message: (e instanceof Error ? e.message : String(e)).split(token).join('…') }
    } finally {
      releaseTokenLock(lock, pid)
    }
  }

  return {
    /** Abort any open long poll (the daemon is stopping); each releases its lock and confirms nothing. */
    stop(): void { for (const c of open) c.abort() },
    /** One look at every asleep agent with the built-in channel. Never throws. */
    async tick(): Promise<WatchOutcome[]> {
      let agents: WatchAgent[]
      try { agents = await d.agents() } catch { return [] }
      const byToken = new Map<string, WatchAgent[]>()
      for (const a of agents) byToken.set(a.token, [...(byToken.get(a.token) ?? []), a])
      const out: WatchOutcome[] = []
      for (const [token, group] of byToken) {
        if (!group.every(a => d.sleepState(a.botDir) === 'asleep')) { out.push({ token: tokenId(token), kind: 'skipped', why: 'awake' }); continue }
        // A wake is already on its way: no poll (it would hold the lock the agent's channel needs, and end in a second anyway).
        const waking = group.filter(a => d.hasWakeRequest(a.botDir))
        if (waking.length) { out.push({ token: tokenId(token), kind: 'held', agents: waking.map(a => a.name) }); continue }
        if (polling.has(token)) { out.push({ token: tokenId(token), kind: 'skipped', why: 'busy' }); continue }
        polling.add(token)
        try { out.push(await pollGroup(token, group)) } finally { polling.delete(token) }
      }
      return out
    },
  }
}

/** Where the machine-wide token locks live (the channel server's default under SEEYOURAI_HOME). */
export const telegramLockDir = (home: string): string => join(home, 'channels', '.telegram-locks')
