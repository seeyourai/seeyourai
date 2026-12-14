// Which running bots still run the code they started with, after an update put new code in place.
// A bot is only restarted when asked, so after `seeyourai update` every running bot is stale until
// it next restarts (update-state.ts: runsOldCode).

import { isDisabled } from '../lib/bot/disabled.ts'
import { botsDirOf, readDeclared, sessionOf } from '../lib/bot/bot-roster.ts'
import { hasSession, sessionCreated } from '../lib/system/tmux.ts'
import { readCodeUpdatedMs, runsOldCode } from './update-state.ts'

/** When its session began, in ms; null = not running or unreadable. */
export async function startedMs(session: string, created: (s: string) => Promise<string | null> = sessionCreated): Promise<number | null> {
  const iso = await created(session).catch(() => null)
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isFinite(ms) ? ms : null
}

/** Does this running bot's session predate the last update? */
export async function isStale(home: string, session: string, created?: (s: string) => Promise<string | null>): Promise<boolean> {
  return runsOldCode({ startedMs: await startedMs(session, created), updatedMs: readCodeUpdatedMs(home) })
}

/** Every running bot of this home that runs old code. */
export async function staleBots(home: string, has: (s: string) => Promise<boolean> = hasSession, created?: (s: string) => Promise<string | null>): Promise<string[]> {
  if (readCodeUpdatedMs(home) === null) return []
  const out: string[] = []
  for (const { name, env } of (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'empty' })) ?? []) {
    if (isDisabled(env)) continue
    const session = sessionOf(name, env)
    if ((await has(session).catch(() => false)) && (await isStale(home, session, created))) out.push(name)
  }
  return out
}
