// Who hears about files the sync holds back. They are the agent's to move, so the agent is told first, also of files held
// since before it was; when one is still held a day after that, the computer's Steward. The owner hears of a secret, and of
// what neither of the two could be told.

import { join } from 'node:path'
import { clearMarker, markerObject, mayRepeat, past, readMarker, writeMarker } from '../lib/core/told-marker.ts'
import { isHeldDeletion, type Held } from './brain-guard.ts'

const FILE = 'HELD_TOLD'
const DAY_MS = 24 * 3600_000

/** `agent`: when the agent was told of it. `up`: the Steward (or the owner) was. */
type Told = Record<string, { at: number; agent?: number; up?: true }>

/** Something about this agent for the computer's Steward. `what` may quote file names and errors; `title` and `todo` never do. */
export interface StewardTrouble {
  title: string
  what: string
  todo: string
}

export interface HeldNotice {
  /** Tells the agent itself; false when it did not go, or the agent is not one to ask. */
  tellAgent?: (subject: string, message: string) => Promise<boolean>
  /** Puts it before this computer's Steward; false when there is none, it is off, or it could not be written. */
  tellSteward?: (trouble: StewardTrouble) => Promise<boolean>
}

export const heldTitle = (agent: string): string => `${agent}: files are not saved in its brain`

const files = (n: number): string => `${n} file${n === 1 ? '' : 's'}`

/** The count's first few, a secret first and with its kind. */
export const namesOf = (held: readonly Held[]): string =>
  [...held].sort((a, b) => Number(!!b.secret) - Number(!!a.secret)).slice(0, 3).map(h => (h.secret ? `${h.path} (${h.secret})` : h.path)).join(', ') + (held.length > 3 ? ` and ${held.length - 3} more` : '')

/** The ones for the owner at once: a secret, and a deletion kept because of one. */
export function forOwner(news: readonly Held[]): Held[] {
  const secret = new Set(news.filter(h => h.secret).map(h => h.path))
  return news.filter(h => h.secret || (h.partner !== undefined && secret.has(h.partner)))
}

const toAgent = (news: readonly Held[]): string => [
  `The sync left ${files(news.length)} out of your brain's git repository: ${namesOf(news)}.`,
  'They are still on disk. Pictures, recordings and big files do not belong there: move them to your data folder, save new ones there from now on, and fix what points to them.',
  ...(news.some(isHeldDeletion) ? ['A deleted file is kept on the remote while a similar new one is held back (likely a move).'] : []),
  '`seeyourai agent brain-check` lists them and names the folder. To keep one in the brain on purpose, list it in `.brain-allow`.',
  'Your owner was not told. If they are still there in a day, this computer\'s Steward is.',
].join('\n')

export interface HeldTold extends HeldNotice {
  stateDir: string
  agent: string
  now: number
  /** The owner, with these words after the agent's name. */
  tellOwner: (message: string) => Promise<boolean>
}

/**
 * Tell about `news` (held since this sync, without the owner's), about what of `held` its agent was never told of, and
 * about what is still there a day after it was. `held`: all that is this agent's to move. `shared`: held files outside its
 * folder, followed up only where this agent is the one that told. Returns true when somebody was told of the news.
 */
export async function tellHeld(o: HeldTold, news: readonly Held[], held: readonly Held[], shared: readonly Held[] = []): Promise<boolean> {
  const file = join(o.stateDir, FILE)
  const was = markerObject(await readMarker(file) ?? '') as Told | null ?? {}
  const all = new Map([...held, ...shared.filter(h => was[h.path]), ...news].map(h => [h.path, h]))
  const told: Told = {}
  for (const path of all.keys()) {
    const w = was[path]
    const agent = past(w?.agent, o.now)
    told[path] = { at: past(w?.at, o.now) ?? o.now, ...(agent === undefined ? {} : { agent }), ...(w?.up === true ? { up: true as const } : {}) }
  }

  const up = async (list: readonly Held[], since: string): Promise<boolean> => {
    const trouble: StewardTrouble = {
      title: heldTitle(o.agent),
      what: `The sync leaves ${files(list.length)} of ${o.agent} out of its brain's git repository${since}: ${namesOf(list)}.\nThey are pictures, recordings or big files, which belong in the agent's data folder; nothing is lost on disk.`,
      todo: `Run \`seeyourai agent brain-check ${o.agent}\` to list them, and get them settled with that agent.`,
    }
    if (await o.tellSteward?.(trouble).catch(() => false)) return true
    return o.tellOwner(`not committing ${files(list.length)} to the brain${since} (${namesOf(list)}).\nMove them to the agent's data folder, or list them in .brain-allow.`).catch(() => false)
  }

  // The agent first, one message for all it was not told of. A deletion is only worth a word when it is news.
  const fresh = new Set(news.map(h => h.path))
  const untold = [...all.values()].filter(h => told[h.path]!.agent === undefined && (fresh.has(h.path) || !isHeldDeletion(h)))
  // One message for all that is due, and none for a deletion: its pin ends by itself.
  const isDue = (h: Held) => {
    const t = told[h.path]!
    return !isHeldDeletion(h) && !t.up && t.agent !== undefined && o.now - t.agent >= DAY_MS
  }
  let last = JSON.stringify(was)
  const save = async (always: boolean): Promise<boolean> => {
    const text = JSON.stringify(told)
    if (!Object.keys(told).length) return clearMarker(file)
    if (text === last && !always) return true
    last = text
    return writeMarker(file, text)
  }
  // Written first when there is something to tell, changed or not, so that it is known whether what follows can be. If not, the day would never run out: whoever is next hears.
  if (!(await save(untold.length > 0 || [...all.values()].some(isDue)))) {
    const list = [...untold, ...held.filter(h => !isHeldDeletion(h) && !untold.includes(h))]
    return list.length > 0 && mayRepeat(o.now) && up(list, '')
  }
  let ok = true
  if (untold.length) {
    if (await o.tellAgent?.(`${files(untold.length)} left out of your brain`, toAgent(untold)).catch(() => false)) {
      for (const h of untold) told[h.path]!.agent = o.now
    } else {
      // It cannot be asked, so the Steward is, at once.
      const rest = untold.filter(h => !told[h.path]!.up)
      if (rest.length) {
        ok = await up(rest, '')
        if (ok) for (const h of rest) told[h.path]!.up = true
      }
    }
  }
  const due = [...all.values()].filter(isDue)
  if (due.length && (await up(due, ' for over a day'))) for (const h of due) told[h.path]!.up = true

  await save(false)
  return ok
}
