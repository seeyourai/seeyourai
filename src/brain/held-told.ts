// Who hears about files the sync holds back. They are the agent's to move, so the agent is told; when one is still held a day
// later, the computer's Steward. The owner hears of a secret, and of what neither of the two could be told.

import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { isHeldDeletion, type Held } from './brain-guard.ts'

const FILE = 'HELD_TOLD'
const DAY_MS = 24 * 3600_000

/** `up`: the Steward (or the owner) was told of it. */
type Told = Record<string, { at: number; up?: true }>

export interface HeldNotice {
  /** Mails the agent itself; false when it did not go, or the agent cannot do anything about it. */
  tellAgent?: (subject: string, message: string) => Promise<boolean>
  /** Mails this computer's Steward; false when there is none, or it is the agent itself. */
  tellSteward?: (subject: string, message: string) => Promise<boolean>
}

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
 * Tell about `news` (held since this sync, without the owner's), and about what of `held` is a day old. `held`: all that is
 * this agent's to move. Returns true when somebody was told of the news.
 */
export async function tellHeld(o: HeldTold, news: readonly Held[], held: readonly Held[]): Promise<boolean> {
  const file = join(o.stateDir, FILE)
  const was: Told = await Bun.file(file).json().then(v => (v && typeof v === 'object' ? v as Told : {}), () => ({}))
  const told: Told = {}
  for (const h of [...held, ...news]) told[h.path] = { at: typeof was[h.path]?.at === 'number' ? was[h.path]!.at : o.now, ...(was[h.path]?.up ? { up: true as const } : {}) }

  const up = async (list: readonly Held[], since: string): Promise<boolean> => {
    if (await o.tellSteward?.(`${o.agent}: ${files(list.length)} not saved in its brain`, `The sync leaves ${files(list.length)} of ${o.agent} out of its brain's git repository${since}: ${namesOf(list)}.\nThey are pictures, recordings or big files, which belong in the agent's data folder; nothing is lost on disk. \`seeyourai agent brain-check ${o.agent}\` lists them. Get it settled with that agent, and tell the owner only if it needs their decision.`).catch(() => false)) return true
    return o.tellOwner(`not committing ${files(list.length)} to the brain${since} (${namesOf(list)}).\nMove them to the agent's data folder, or list them in .brain-allow.`).catch(() => false)
  }
  let ok = true
  if (news.length && !(await o.tellAgent?.(`${files(news.length)} left out of your brain`, toAgent(news)).catch(() => false))) {
    ok = await up(news, '')
    if (ok) for (const h of news) told[h.path]!.up = true
  }
  // One message for all that is due, and none for a deletion: its pin ends by itself.
  const due = held.filter(h => !isHeldDeletion(h) && !told[h.path]!.up && o.now - told[h.path]!.at >= DAY_MS)
  if (due.length && (await up(due, ' for over a day'))) for (const h of due) told[h.path]!.up = true

  const text = JSON.stringify(told)
  if (!Object.keys(told).length) await rm(file, { force: true }).catch(() => {})
  else if (text !== JSON.stringify(was)) await writeFileAtomic(file, text).catch(() => {})
  return ok
}
