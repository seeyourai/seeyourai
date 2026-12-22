// BRAIN CHANGE NOTICES: when part of an agent's brain changes, its live instances get one short line.
//
// An instance starts from a snapshot of the brain, so it would otherwise keep working from an old copy of a
// note or skill the agent has since changed. Accepting a proposal queues an event here; the instance service
// (instances/instances.ts) flushes the events after a quiet window as ONE message per instance, and also
// queues an event for a part the primary session committed itself (seen as a change of the brain's HEAD).
//
// Who made the change comes from the record that caused it (the change record's `source`), never from words in
// its content. The paths are rebuilt here from a strict pattern, so a path in a message can name nothing else.

import { mkdir, readdir, readFile, rename, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { join } from 'node:path'
import { checkAgent } from './brain-changes.ts'

/** Events within this long of the first one go out together. */
export const NOTICE_WINDOW_MS = 30_000
/** Parts named in one message; the rest are counted. */
export const NOTICE_CAP = 20

export interface NoticeEvent {
  /** `memory` or `skill`. */
  part: 'memory' | 'skill'
  /** `memory/<name>.md` or `.agents/skills/<slug>`. */
  path: string
  /** `primary`, `instance i-<hex>` or `job <id>`: built from a record. */
  source: string
  /** The instance that made it, so it is not told about its own change. */
  author?: string
  /** A short commit id, or 'not committed yet'. */
  commit: string
  at: number
}

const NOTE_RE = /^memory\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md$/
const SKILL_RE = /^\.agents\/skills\/([a-z0-9][a-z0-9-]{0,63})(?:\/|$)/

/** The part and the clean path a repo-relative path belongs to, or null when it is not a note or skill. */
export function partOf(rel: string): { part: 'memory' | 'skill'; path: string } | null {
  if (NOTE_RE.test(rel)) return { part: 'memory', path: rel }
  const s = SKILL_RE.exec(rel)
  return s ? { part: 'skill', path: `.agents/skills/${s[1]}` } : null
}

/** Who a change record names: `source` is `job:<id>` or `instance:<i-id>`; anything else is 'unknown'. */
export function whoOf(source: string): { label: string; author?: string } {
  const j = /^job:([A-Za-z0-9_-]{1,40})$/.exec(source)
  if (j) return { label: `job ${j[1]}` }
  const i = /^instance:(i-[a-f0-9]{8})$/.exec(source)
  if (i) return { label: `instance ${i[1]}`, author: i[1]! }
  return { label: 'unknown' }
}

/** At most this many events wait per agent; more are dropped (a notice is a pointer, the files are the truth). */
export const NOTICE_QUEUE_MAX = 200
/** An accepted file is not announced a second time as the primary's commit within this long. */
export const ANNOUNCED_MS = 10 * 60_000

const dirOf = (home: string, agent: string) => join(home, 'instances', 'notices', agent)
const eventsDir = (home: string, agent: string) => join(dirOf(home, agent), 'events')
const announcedFile = (home: string, agent: string) => join(dirOf(home, agent), 'announced.json')
const EV_RE = /^(\d{10,16})-[0-9a-f]{8}\.json$/

/** Remember a change for the next flush: one file per event, so a writer never touches another's. Never throws: a notice must not break an accept. */
export async function queueNotice(home: string, agent: string, ev: NoticeEvent): Promise<void> {
  try {
    checkAgent(agent)
    const dir = eventsDir(home, agent)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if ((await readdir(dir)).filter(n => EV_RE.test(n)).length >= NOTICE_QUEUE_MAX) return
    await writeFileAtomic(join(dir, `${String(ev.at).padStart(13, '0')}-${randomBytes(4).toString('hex')}.json`), JSON.stringify(ev), { mode: 0o600 })
    // A change with a record behind it (not the primary's own commit) is remembered, so the commit that follows it is not announced again.
    if (ev.source !== 'primary') {
      await markAnnounced(home, agent, ev.path, ev.at)
    }
  } catch { /* best effort */ }
}

/** The commit of this path that follows is not announced (wasAnnounced). On its own: a change nobody is to be told of. Never throws. */
export async function markAnnounced(home: string, agent: string, path: string, at: number): Promise<void> {
  try {
    checkAgent(agent)
    await mkdir(dirOf(home, agent), { recursive: true, mode: 0o700 })
    await writeFileAtomic(announcedFile(home, agent), JSON.stringify({ ...await readAnnounced(home, agent), [path]: at }), { mode: 0o600 })
  } catch { /* best effort */ }
}

async function readAnnounced(home: string, agent: string): Promise<Record<string, number>> {
  try { return JSON.parse(await readFile(announcedFile(home, agent), 'utf8')) as Record<string, number> } catch { return {} }
}

/** Was this path announced from a record lately (so the primary's commit of it is the same change)? */
export async function wasAnnounced(home: string, agent: string, path: string, now: number): Promise<boolean> {
  checkAgent(agent)
  const t = (await readAnnounced(home, agent))[path]
  return typeof t === 'number' && now - t < ANNOUNCED_MS
}

/** The queued events once the first is `windowMs` old. Each file is claimed by renaming it, then read, so two takers never share one. */
export async function takeDueNotices(home: string, agent: string, now: number, windowMs = NOTICE_WINDOW_MS): Promise<NoticeEvent[] | null> {
  checkAgent(agent)
  const dir = eventsDir(home, agent)
  const names = (await readdir(dir).catch(() => [] as string[])).filter(n => EV_RE.test(n)).sort()
  if (!names.length || now - Number(EV_RE.exec(names[0]!)![1]) < windowMs) return null
  const evs: NoticeEvent[] = []
  for (const n of names) {
    const mine = join(dir, `${n}.taken`)
    try { await rename(join(dir, n), mine) } catch { continue }
    try {
      const e = JSON.parse(await readFile(mine, 'utf8')) as NoticeEvent
      const p = partOf(e.path)
      if (p && typeof e.at === 'number') evs.push({ ...e, part: p.part, path: p.path })
    } catch { /* skip a torn file */ }
    await unlink(mine).catch(() => {})
  }
  return evs.length ? evs : null
}

/** One line for one instance: the events not made by it and not older than it, one per path (a record-sourced one wins over the primary's), capped. Null when nothing is left. */
export function noticeFor(inst: { id: string; created: number; remote?: unknown }, events: NoticeEvent[], cap = NOTICE_CAP): string | null {
  const byPath = new Map<string, NoticeEvent>()
  for (const e of events) {
    if (e.author === inst.id || e.at < inst.created) continue
    const had = byPath.get(e.path)
    if (had && had.source !== 'primary' && e.source === 'primary') continue
    byPath.set(e.path, e)
  }
  const list = [...byPath.values()]
  if (!list.length) return null
  const shown = list.slice(0, cap).map(e => `${e.path} (${e.source}, ${e.commit})`)
  const more = list.length - shown.length
  const head = `Brain changed: ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`
  return inst.remote
    ? `${head} Your copy is from when you started and does not have the new version. Ask the original if you rely on it.`
    : `${head} Read the changed file again before you rely on your copy.`
}
