// One thing at a time per bot, across processes: a Restart from a terminal must not
// meet a Stop from the dashboard half way. A lock names its process, so one left by a
// crash is taken over.

import { randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pidAlive } from '../lib/core/proc.ts'

export type BotAction = 'start' | 'stop' | 'restart' | 'remove' | 'service'
const DOING: Record<BotAction, string> = { start: 'started', stop: 'stopped', restart: 'restarted', remove: 'removed', service: 'configured' }

/** Longer than any of them takes. */
const STALE_MS = 5 * 60_000

interface Held {
  id: string
  pid: number
  what: BotAction
  at: number
}

export class BotBusyError extends Error {}

const lockFile = (home: string, bot: string) => join(home, 'locks', `${encodeURIComponent(bot)}.lock`)

/** null = there is none. */
async function read(file: string): Promise<{ text: string; held: Held | null } | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    throw new Error(`cannot read the lock ${file} (${code}). Was seeyourai run with sudo? Delete that file.`)
  }
  try {
    const h = JSON.parse(text) as Held
    return { text, held: typeof h.pid === 'number' && typeof h.at === 'number' ? h : null }
  } catch {
    return { text, held: null }
  }
}

const current = (h: Held | null, now = Date.now()) => h !== null && now - h.at < STALE_MS && pidAlive(h.pid)

/** What is being done to this bot right now, as a sentence, or null. */
export async function botBusy(home: string, bot: string): Promise<string | null> {
  const r = await read(lockFile(home, bot)).catch(() => null) // whoever takes it says why
  return r && current(r.held) ? `${bot} is being ${DOING[r.held!.what] ?? 'worked on'} right now` : null
}

async function take(file: string, mine: Held): Promise<boolean> {
  try {
    // Written before it is there to be read.
    const tmp = `${file}.${mine.id}`
    const f = await open(tmp, 'wx', 0o600)
    await f.writeFile(JSON.stringify(mine))
    await f.close()
    try {
      await link(tmp, file)
      return true
    } finally {
      await rm(tmp, { force: true })
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

export async function withBotLock<T>(home: string, bot: string, what: BotAction, fn: () => Promise<T>, waitMs = 60_000): Promise<T> {
  const file = lockFile(home, bot)
  await mkdir(join(home, 'locks'), { recursive: true })
  const mine: Held = { id: randomUUID(), pid: process.pid, what, at: Date.now() }
  for (const until = Date.now() + waitMs; !(await take(file, { ...mine, at: Date.now() })); ) {
    const there = await read(file)
    // Let go of or taken over just now; when it stays like this, it cannot be taken.
    const stuck = async () => {
      if (Date.now() > until) throw new Error(`cannot take the lock ${file}. Delete it if nothing is being done to ${bot}.`)
      await new Promise(r => setTimeout(r, 10))
    }
    if (!there) {
      await stuck()
      continue
    }
    if (!current(there.held)) {
      // Only the one that was looked at: someone may just have taken it over.
      const aside = `${file}.${mine.id}.old`
      if (await rename(file, aside).then(() => true, () => false)) {
        const got = await readFile(aside, 'utf8').catch(() => '')
        if (got !== there.text) await link(aside, file).catch(() => {})
        await rm(aside, { force: true })
      } else await stuck()
      continue
    }
    // Two starts are one start; the second finds it running.
    if (!(what === 'start' && there.held!.what === 'start') || Date.now() > until) throw new BotBusyError(`${bot} is being ${DOING[there.held!.what] ?? 'worked on'} right now`)
    await new Promise(r => setTimeout(r, 50))
  }
  try {
    return await fn()
  } finally {
    if ((await read(file).catch(() => null))?.held?.id === mine.id) await rm(file, { force: true })
  }
}
