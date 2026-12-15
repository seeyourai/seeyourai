// An open page that heals itself. Pure rules (no DOM, no timers), so the tests can run them:
//  - when the thread is read again (the socket came back, the tab woke, the network returned),
//    which lines are new, and whether what is held is cut off from what was read;
//  - when the safety poll is due while the socket says it is open (a socket can be open and dead:
//    the daemon restarted, or the phone suspended the tab, and no close ever arrived);
//  - the "Updated to vX" banner, and the one case where the page may reload itself.

/** While the socket reports OPEN, the thread is still read this often: the backstop for a socket that is open and dead. */
export const BACKSTOP_MS = 30_000
/** The poll that runs while the socket is down. */
export const DOWN_POLL_MS = 4_000
/** How long the page must have been left alone before it may reload itself. */
export const IDLE_RELOAD_MS = 60_000

/** Should the thread be read now? Down: every DOWN_POLL_MS. Open: only as a backstop, every BACKSTOP_MS. */
/** Whether a chat page keeps its live socket open. A hidden page (the app in the background, the screen off)
 *  closes it, so the server stops pushing frames that wake the phone, and opens it again when shown; during a
 *  call it stays, since the call goes on with the screen off. */
export function socketWanted(o: { hidden: boolean; inCall: boolean }): boolean {
  return !o.hidden || o.inCall
}

export function pollDue(o: { open: boolean; lastReadAt: number; now: number }): boolean {
  return o.now - o.lastReadAt >= (o.open ? BACKSTOP_MS : DOWN_POLL_MS)
}

/** A read that has waited this long is taken as lost (its socket died), so the next one may start. */
export const READ_STALE_MS = 20_000

/**
 * One thread read at a time: a slow dashboard is not asked again behind itself (each repeat would
 * only take another of the browser's few sockets to the host). `begin` says whether a read may
 * start now, and if so marks it started; `end` marks it done. Time is passed in.
 */
export function readGate(staleMs = READ_STALE_MS): { begin(now: number): boolean; end(): void } {
  let since: number | null = null
  return {
    begin(now) {
      if (since !== null && now - since < staleMs) return false
      since = now
      return true
    },
    end() { since = null },
  }
}

/** Lines of `incoming` not yet held (by id), in the order given, each once even if it repeats; `seen` is every id held. */
export function freshLines<T extends { id: string }>(incoming: readonly T[], seen: ReadonlySet<string>): T[] {
  const out: T[] = []
  const add = new Set<string>()
  for (const m of incoming) {
    if (seen.has(m.id) || add.has(m.id)) continue
    add.add(m.id)
    out.push(m)
  }
  return out
}

/**
 * `held` with `fresh` added: at the end when they are newer than what is held (the usual case), else each
 * where its timestamp puts it. A socket that replays old lines after a newer read must not leave the
 * view ending at an old message.
 */
export function mergeFresh<T extends { ts: string }>(held: readonly T[], fresh: readonly T[]): T[] {
  const last = held.length ? Date.parse(held[held.length - 1]!.ts) : -Infinity
  if (!fresh.some(m => Date.parse(m.ts) < last)) return [...held, ...fresh]
  const out = [...held]
  for (const m of fresh) {
    const t = Date.parse(m.ts)
    let i = out.length
    while (i > 0 && Date.parse(out[i - 1]!.ts) > t) i--
    out.splice(i, 0, m)
  }
  return out
}

/**
 * A full read that meets nothing held means more came in than one read holds, so what is held is
 * cut off from it: start again from the read rather than leave a hole. Otherwise merge by id.
 */
export function gapAction(o: { heldCount: number; readIds: readonly string[]; seen: ReadonlySet<string>; readSize: number }): 'merge' | 'restart' {
  if (o.heldCount && o.readIds.length >= o.readSize && !o.readIds.some(id => o.seen.has(id))) return 'restart'
  return 'merge'
}

/** The version a /healthz answer names, or null when it names none. */
export function healthVersion(body: unknown): string | null {
  const v = (body as { version?: unknown } | null | undefined)?.version
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(v) ? v : null
}

/** A version as shown to a person: "v2026.12.26" (a "v" is added to a number). */
export const versionLabel = (v: string): string => (/^\d/.test(v) ? `v${v}` : v)

/**
 * What the page remembers about the daemon it loaded from: the first version it saw (`baseline`),
 * and the newer one once the daemon reports it (`updatedTo`). A failed read changes nothing.
 */
export interface VersionState { baseline: string | null; updatedTo: string | null }
export const noVersionYet: VersionState = { baseline: null, updatedTo: null }

export function seeVersion(s: VersionState, seen: string | null): VersionState {
  if (!seen) return s
  if (!s.baseline) return { baseline: seen, updatedTo: null }
  return seen === s.baseline ? { baseline: s.baseline, updatedTo: null } : { baseline: s.baseline, updatedTo: seen }
}

/** The banner's words. */
export const updatedLine = (version: string): string => `Updated to ${/^v/i.test(version) ? version : `v${version}`}`

/** What the page knows about whether it is being used. */
export interface UseFacts {
  /** ms since the last tap, key or scroll. */
  idleMs: number
  /** Any chat box holds unsent text. */
  draft: boolean
  /** A text field on the page has focus and text in it. */
  typing: boolean
  /** A call or a recording is on. */
  busy?: boolean
}

/** The page may reload itself only when left alone for a while with nothing typed: a reload clears every unsent draft. */
export function canAutoReload(f: UseFacts, minIdleMs: number = IDLE_RELOAD_MS): boolean {
  return f.idleMs >= minIdleMs && !f.draft && !f.typing && !f.busy
}
