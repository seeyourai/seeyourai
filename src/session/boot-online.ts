// After the computer restarted: one "back online" message for the computer, not one for each agent. Each agent that comes
// up adds its name; the first also has a process started that waits for the others and sends. A send that never happened
// is made by a later arrival, or by the tick. Which start of the computer it is, the system says (lib/system/boot-id.ts):
// a message is sent only during its own. The times in here are how long the computer has been on, which setting the clock
// (Linux without a hardware clock does so minutes after the start) does not move.
//
//   <home>/.watchdog/boot-online/<boot id>/up/<agent>   who is up
//   .../first     when the first one came            .../sent     when the message went
//   .../sending   somebody is at it                  .../tried    the tick's last try

import { randomUUID } from 'node:crypto'
import { link, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clearMarker, justTried, mayRepeat, pastStamp, readMarker, writeMarker } from '../lib/core/told-marker.ts'
import { computerUpMs, parseBootId } from '../lib/system/boot-id.ts'

/** With nothing stored for an agent, a start this soon after the computer's is the one that caused it. */
const JUST_BOOTED_MS = 15 * 60_000
/** Sent once no further agent has come up for this long, and after at most `MAX_WAIT_MS`. */
export const QUIET_MS = 2 * 60_000
export const MAX_WAIT_MS = 10 * 60_000
/** A send not made this long after the first arrival is anybody's to make. */
export const OVERDUE_MS = 15 * 60_000
const LOOK_MS = 15_000
const TRIES = 30
const OLD_MS = 24 * 3600_000

const rootOf = (home: string) => join(home, '.watchdog', 'boot-online')
/** Makes the file, whole from the start, unless it is there. False too when it cannot be made. */
async function create(p: string, text: string): Promise<boolean> {
  const own = `${p}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(own, text)
    await link(own, p)
    return true
  } catch {
    return false
  } finally {
    await rm(own, { force: true }).catch(() => {})
  }
}
const stampIn = async (dir: string, name: string, now: number): Promise<number | undefined> => pastStamp(await readMarker(join(dir, name)), now)

/**
 * Is this the agent's first start since the computer restarted? Remembers the start either way, and says no when it
 * cannot: every later start would count as the first one too, and be left to a message that has gone. `upMs`: how long
 * the computer has been on.
 */
export async function firstStartSinceBoot(stateDir: string, boot: string | null, upMs: number): Promise<boolean> {
  if (boot === null) return false
  const file = join(stateDir, 'boot_seen')
  const was = parseBootId(await readMarker(file))
  if (was === boot || !(await writeMarker(file, boot))) return false
  return was !== null || upMs < JUST_BOOTED_MS
}

/**
 * This agent is up after a restart of the computer. `first`: start the process that sends. `joined`: somebody else will
 * send. `overdue`: nobody did, send now. `gone`: the message went before this one came up. Throws when it cannot be kept.
 */
export async function arriveAfterBoot(home: string, boot: string, agent: string, now: number): Promise<'first' | 'joined' | 'overdue' | 'gone'> {
  const dir = join(rootOf(home), boot)
  if ((await stampIn(dir, 'sent', now)) !== undefined) return 'gone'
  await mkdir(join(dir, 'up'), { recursive: true })
  await writeFile(join(dir, 'up', agent), String(now))
  if (await create(join(dir, 'first'), String(now))) return 'first'
  // The first one may have looked at the time a moment after this one did.
  const first = await stampIn(dir, 'first', now + LOOK_MS)
  return first === undefined || now - first >= OVERDUE_MS ? 'overdue' : 'joined'
}

export interface BootSend {
  /** Sends the message for these agents; true when it went. */
  send: (agents: string[]) => Promise<boolean>
  /** Which start of the computer this is, now. */
  boot: () => string | null
  /** How long the computer has been on. */
  now?: () => number
}

/** Sends the one message, unless it went, another process is sending it, or the computer has restarted since. True when it has gone. */
export async function sendBootNotice(home: string, boot: string, o: BootSend): Promise<boolean> {
  if (o.boot() !== boot) return false
  const dir = join(rootOf(home), boot)
  const sending = join(dir, 'sending')
  const now = (o.now ?? computerUpMs)()
  if ((await stampIn(dir, 'sent', now)) !== undefined) return true
  const agents = (await readdir(join(dir, 'up')).catch(() => [] as string[])).sort()
  if (!agents.length) return false
  if (!(await create(sending, String(now)))) {
    // A sender that died leaves this behind.
    const since = await stampIn(dir, 'sending', now)
    if (since !== undefined && now - since < QUIET_MS) return false
    await writeMarker(sending, String(now))
  }
  const went = await o.send(agents).catch(() => false)
  if (went) await writeMarker(join(dir, 'sent'), String(now))
  await clearMarker(sending)
  return went
}

/** The waiting process: until the others are up, then send, and again each minute while it cannot (no network yet). */
export async function waitAndSend(home: string, boot: string, o: BootSend & { sleep: (ms: number) => Promise<unknown> }): Promise<boolean> {
  const now = o.now ?? computerUpMs
  const started = now()
  const up = join(rootOf(home), boot, 'up')
  const newest = async () => {
    const names = await readdir(up).catch(() => [] as string[])
    return Math.max(started, ...await Promise.all(names.map(async n => (await stampIn(up, n, now())) ?? 0)))
  }
  for (let waited = 0; waited < MAX_WAIT_MS && now() - await newest() < QUIET_MS; waited += LOOK_MS) await o.sleep(LOOK_MS)
  for (let i = 0; i < TRIES && o.boot() === boot; i++) {
    if (await sendBootNotice(home, boot, o)) return true
    await o.sleep(60_000)
  }
  return false
}

/** For the tick: this start's message, long due and never sent. What earlier starts left is not sent any more, and goes after a day. */
export async function sendOverdueBootNotice(home: string, o: BootSend): Promise<void> {
  const root = rootOf(home)
  const names = await readdir(root).catch(() => [] as string[])
  const boot = names.length ? o.boot() : null
  if (boot === null) return
  const now = (o.now ?? computerUpMs)()
  for (const name of names.filter(n => n !== boot)) {
    if (Date.now() - await stat(join(root, name)).then(s => s.mtimeMs, () => Infinity) > OLD_MS) await rm(join(root, name), { recursive: true, force: true }).catch(() => {})
  }
  const dir = join(root, boot)
  if (!names.includes(boot) || (await stampIn(dir, 'sent', now)) !== undefined) return
  const first = await stampIn(dir, 'first', now)
  if ((first !== undefined && now - first < OVERDUE_MS) || justTried(await stampIn(dir, 'tried', now), now)) return
  if (!(await writeMarker(join(dir, 'tried'), String(now))) && !mayRepeat(now)) return
  await sendBootNotice(home, boot, o)
}
