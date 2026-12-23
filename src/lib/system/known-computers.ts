// Every seeyourai computer this one has ever seen on the tailnet, so one that stops
// answering is shown as offline instead of vanishing. Discovery (commands/discover.ts)
// only ever sees the computers that answer right now.
//
// A computer can also be HIDDEN: kept on the list, but left alone. Nothing here contacts a
// hidden computer (no probe, no fleet list, no chat, no mail), and its own calls in (its
// mail above all) are refused (remote-services.ts refuseHiddenCaller), until it is un-hidden;
// it stays hidden across restarts and when it shows up on the tailnet again. hiddenIn() is
// the one check every path to or from another computer goes through.
//
// One small JSON file in the seeyourai home, `computers.json`. The dashboard daemon is
// its only writer (computers/services.ts); the CLI only reads it. A write is
// atomic, and happens only when something about a computer changed, or when its
// last-seen time has moved on by LAST_SEEN_STEP_MS: a computer that keeps answering
// does not rewrite the file on every probe.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'

/** What is remembered about a computer: enough to name it, reach it, and list its bots. */
export interface KnownComputer {
  /** Its short name on the tailnet, the `@host` half of a bot's address. Unique, compared case-blind. */
  name: string
  /** The name it reported for itself, when it did. */
  hostname?: string
  ip: string
  port: number
  os?: string
  /** Tailscale's stable id for it, so a worker enrolled from it is still known as this computer while it is off. */
  nodeId?: string
  /** The seeyourai version it last reported. */
  version?: string
  /** Its bots, as it last listed them. */
  bots: { name: string; status: string }[]
  /** ISO time it last answered. */
  lastSeen: string
  /** Hidden here: never contacted, and left out of every list but the Hidden one, until un-hidden. */
  hidden?: true
  /** "Tell me if it goes quiet" is on for it here (computers/quiet-watch.ts): this computer watches it and tells the owner. */
  watch?: true
}

/** A computer that answered just now, as discovery describes it. */
export interface SeenComputer {
  name: string
  hostname?: string
  ip: string
  port: number
  os?: string
  nodeId?: string
  version?: string
  bots?: { name: string; status: string }[]
  /** This computer itself: never remembered, it is never offline to itself. */
  self?: boolean
}

/** How far last-seen may lag before it is written again on its own. */
export const LAST_SEEN_STEP_MS = 5 * 60_000

export const computersFile = (home: string): string => join(home, 'computers.json')

const key = (name: string) => name.toLowerCase()

function isComputer(c: unknown): c is KnownComputer {
  if (!c || typeof c !== 'object') return false
  const o = c as Record<string, unknown>
  return typeof o.name === 'string' && !!o.name && typeof o.ip === 'string' && typeof o.port === 'number' &&
    typeof o.lastSeen === 'string' && Number.isFinite(Date.parse(o.lastSeen)) && Array.isArray(o.bots) &&
    (o.hidden === undefined || o.hidden === true) && (o.watch === undefined || o.watch === true)
}

/**
 * The remembered computers, by name. None when there is no file yet. A damaged file is
 * said on stderr and read as none (it is rebuilt as computers answer), never thrown:
 * the dashboard must still list the computers that answer.
 */
export function readKnownComputers(home: string): KnownComputer[] {
  let text: string
  try {
    text = readFileSync(computersFile(home), 'utf8')
  } catch {
    return []
  }
  try {
    const list = (JSON.parse(text) as { computers?: unknown }).computers
    if (!Array.isArray(list)) throw new Error('no "computers" list')
    return list.filter(isComputer).sort((a, b) => a.name.localeCompare(b.name))
  } catch (e) {
    console.error(`computers: ${computersFile(home)} is damaged (${e instanceof Error ? e.message : String(e)}); starting a new list`)
    return []
  }
}

export async function saveKnownComputers(home: string, known: readonly KnownComputer[]): Promise<void> {
  await writeFileAtomic(computersFile(home), JSON.stringify({ computers: known }, null, 2) + '\n')
}

const sameBots = (a: KnownComputer['bots'], b: KnownComputer['bots']) =>
  a.length === b.length && a.every((x, i) => x.name === b[i]!.name && x.status === b[i]!.status)

/**
 * `known` with the computers in `seen` remembered as seen at `now`. Pure. `changed` is
 * whether the result is worth writing: a new computer, a new address, version, name or
 * bot list, or a last-seen older than LAST_SEEN_STEP_MS. What a computer did not say
 * (an older one has no bot list) keeps its remembered value.
 */
export function rememberSeen(known: readonly KnownComputer[], seen: readonly SeenComputer[], now: number): { known: KnownComputer[]; changed: boolean } {
  const byName = new Map(known.map(c => [key(c.name), c]))
  let changed = false
  const at = new Date(now).toISOString()
  for (const s of seen) {
    if (s.self || !s.name) continue
    const was = byName.get(key(s.name))
    // A look that gives no id keeps the remembered one only at the same address: a name alone does not say it is the same machine.
    const nodeId = s.nodeId ?? (was?.ip === s.ip ? was.nodeId : undefined)
    const next: KnownComputer = {
      name: s.name,
      ...((s.hostname ?? was?.hostname) ? { hostname: s.hostname ?? was?.hostname } : {}),
      ip: s.ip,
      port: s.port,
      ...((s.os ?? was?.os) ? { os: s.os ?? was?.os } : {}),
      ...(nodeId ? { nodeId } : {}),
      ...((s.version ?? was?.version) ? { version: s.version ?? was?.version } : {}),
      bots: (s.bots ?? was?.bots ?? []).map(b => ({ name: b.name, status: b.status })),
      lastSeen: at,
      // Being seen again never un-hides a computer: only the operator does.
      ...(was?.hidden ? { hidden: true as const } : {}),
      // Nor does it change whether it is watched: only the owner does.
      ...(was?.watch ? { watch: true as const } : {}),
    }
    const differs = !was || was.name !== next.name || was.hostname !== next.hostname || was.ip !== next.ip || was.port !== next.port ||
      was.os !== next.os || was.nodeId !== next.nodeId || was.version !== next.version || !sameBots(was.bots, next.bots) ||
      now - Date.parse(was.lastSeen) >= LAST_SEEN_STEP_MS
    if (differs) {
      byName.set(key(s.name), next)
      changed = true
    }
    // A renamed computer: its id belongs to the name it answers to now, not to the entry left under the old one.
    for (const [k, c] of byName) {
      if (!nodeId || k === key(s.name) || c.nodeId !== nodeId) continue
      const { nodeId: _old, ...rest } = c
      byName.set(k, rest)
      changed = true
    }
  }
  return { known: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)), changed }
}

/** The remembered computers, not hidden, that are not in `answered` (names, case-blind). */
export function notAnswering(known: readonly KnownComputer[], answered: Iterable<string>): KnownComputer[] {
  const here = new Set([...answered].map(key))
  return known.filter(c => !c.hidden && !here.has(key(c.name)))
}

/** How a computer is named when asking whether it is hidden: any of its name, its own hostname, its address. */
export interface ComputerRef {
  name?: string
  hostname?: string
  ip?: string
}

/**
 * The hidden computer in `known` that `ref` names, or undefined when it may be contacted.
 * THE check: discovery skips what it matches before probing, the dashboard's list leaves it
 * out (so no fleet list or chat reaches it), mail to it is refused, and so are its calls in. Matched case-blind
 * on the name or hostname (a MagicDNS name by its first label), or on the address.
 */
export function hiddenIn(known: readonly KnownComputer[], ref: ComputerRef): KnownComputer | undefined {
  const names = new Set([ref.name, ref.hostname].filter((n): n is string => !!n).flatMap(n => /^[\d.]+$/.test(n) ? [n] : [key(n), key(n.split('.')[0]!)]))
  return known.find(c => c.hidden && (names.has(key(c.name)) || (!!c.hostname && names.has(key(c.hostname))) || (!!ref.ip && ref.ip === c.ip)))
}

/** hiddenIn() over the list kept in `home`. For a process that does not hold the list itself (the CLI, mail). */
export function hiddenComputer(home: string, ref: ComputerRef): KnownComputer | undefined {
  return hiddenIn(readKnownComputers(home), ref)
}

/** Thrown when something would contact a hidden computer: said, never a silent drop. */
export class HiddenComputerError extends Error {
  constructor(public computer: string) {
    super(`${computer} is hidden on this computer, so nothing here contacts it; unhide it on the dashboard's Machines page (Computers → Hidden) to reach it again`)
  }
}

/** `known` with the computer called `name` hidden (or not), and whether it is on the list. Pure. */
export function setHidden(known: readonly KnownComputer[], name: string, hidden: boolean): { known: KnownComputer[]; found: boolean } {
  let found = false
  const next = known.map(c => {
    if (key(c.name) !== key(name)) return c
    found = true
    const { hidden: _was, ...rest } = c
    return hidden ? { ...rest, hidden: true as const } : rest
  })
  return { known: next, found }
}

/** `known` with the computer called `name` watched for going quiet (or not), and whether it is on the list. Pure. */
export function setWatch(known: readonly KnownComputer[], name: string, watch: boolean): { known: KnownComputer[]; found: boolean } {
  let found = false
  const next = known.map(c => {
    if (key(c.name) !== key(name)) return c
    found = true
    const { watch: _was, ...rest } = c
    return watch ? { ...rest, watch: true as const } : rest
  })
  return { known: next, found }
}

/** `known` without the computer called `name`, and whether it was there. Pure. */
export function forgetComputer(known: readonly KnownComputer[], name: string): { known: KnownComputer[]; removed: boolean } {
  const rest = known.filter(c => key(c.name) !== key(name))
  return { known: rest, removed: rest.length !== known.length }
}
