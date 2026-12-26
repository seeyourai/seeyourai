// The one place that hands out an API key and counts what it cost. A key is taken for one run of one job: all that the run may spend is
// set aside first, so two jobs that start together near the amount cannot both have the last of it; its real cost replaces that at the
// end. A run whose cost nobody reports counts as all it had set aside. Everything that changes a file goes one after the other.

import { randomBytes } from 'node:crypto'
import { keyPassed, type KeyStanding } from '../ai-setup/view.ts'
import { isWorkspaceId } from '../harness/index.ts'
import { countedOver, dayOf, pastDate, shareToday, withDate } from './month.ts'
import { type ComputerId, emptyUse, isKeyDate, isMoney, type KeyList, MAX_KEYS, NAME_RE, newKeyProblem, readList, readUse, type StoredKey, type Use, writeList, writeUse } from './store.ts'
import type { ApiKeyChange, ApiKeysAnswer, KeyError } from './types.ts'

/** Who started the job: the owner's own signed-in hand, or anybody else (an agent, a queue, a clone, another job). */
export type StartedBy = 'owner' | 'agents'
/** A computer as the page names it. */
export interface KeyComputer { id: ComputerId; name: string; here?: true; ownKey?: true; old?: true }
export interface TakenKey { id: string; name: string; key: string; workspaceId?: string; /** What this run may spend. */ usd: number }

/** A change that is refused, in words for the owner. */
export class KeyChangeError extends Error {}

/** So many jobs in a row that end on an error of the API, with no answer before it, take a key out until the owner says that it is good. */
export const KEY_FAILS = 3
/** How long a key is left alone when the API has too much to do. */
export const REST_MS = 15 * 60_000
const RANK = ['credit', 'failing', 'wrong'] as const

const cents = (n: number): number => Math.round(n * 1e6) / 1e6

const goodAgain = (k: StoredKey): void => { delete k.refused; delete k.fails; delete k.restsUntil }

function figures(k: StoredKey, use: Use, now: number): { used: number; before: number; running: number; runs: number } {
  const [first, today] = [dayOf(countedOver(now, k).start), dayOf(now)]
  let used = 0, before = 0
  // A day after today (the clock was set back) counts: it was used.
  for (const [day, usd] of Object.entries(use.days[k.id] ?? {})) if (day >= first) { used += usd; if (day < today) before += usd }
  const open = Object.values(use.open).filter(r => r.key === k.id)
  const running = open.reduce((n, r) => n + r.usd, 0)
  return { used: cents(used + running), before: cents(before), running: cents(running), runs: open.length }
}

function standing(k: StoredKey, use: Use, now: number): KeyStanding {
  const { used, before } = figures(k, use, now)
  const month = countedOver(now, k)
  const refused = k.refused && (k.refused.is !== 'credit' || k.refused.at >= month.start) ? k.refused.is : undefined
  const ahead = k.useUp && used - before < shareToday({ amountUsd: k.amountUsd, usedBefore: before, now, ...(k.expires ? { expires: k.expires } : {}) })
  return {
    id: k.id, name: k.name, on: k.on, amountUsd: k.amountUsd, usedUsd: used, renewsAt: month.end,
    ...(k.expires && !k.expires.monthly ? { once: true as const } : {}), ...(pastDate(now, k.expires) ? { ended: true as const } : {}), ...(refused ? { refused } : {}), ...(k.restsUntil !== undefined && k.restsUntil > now && k.restsUntil <= now + REST_MS ? { restsUntil: k.restsUntil } : {}), ...(ahead ? { ahead: true as const } : {}),
  }
}

export type KeyDesk = ReturnType<typeof createKeyDesk>

export function createKeyDesk(o: { home: string; now?: () => number }) {
  const now = o.now ?? Date.now
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = last.then(fn)
    last = p.catch(() => {})
    return p
  }
  const allowed = (list: KeyList, computer: ComputerId, by: StartedBy): StoredKey[] =>
    by === 'owner' || list.agents.includes(computer) ? list.keys.filter(k => k.computers.includes(computer)) : []
  /** A cost that nobody has reported yet is all that was set aside. */
  const book = (use: Use, run: string, cost: number | undefined): boolean => {
    const at = use.open[run], was = use.guessed[run]
    const add = (key: string, day: string, usd: number) => { const d = use.days[key] ??= {}; d[day] = cents(Math.max(0, (d[day] ?? 0) + usd)) }
    if (at) {
      delete use.open[run]
      const day = dayOf(now())
      add(at.key, day, cost ?? at.usd)
      if (cost === undefined) use.guessed[run] = { key: at.key, usd: at.usd, day }
      return true
    }
    if (!was || cost === undefined) return false
    delete use.guessed[run]
    add(was.key, was.day, cost - was.usd)
    return true
  }

  return {
    /** The keys that a job started by `by` may use on that computer, in the owner's order. None when a file cannot be read. */
    async offered(computer: ComputerId, by: StartedBy): Promise<KeyStanding[]> {
      try {
        const keys = allowed(await readList(o.home), computer, by)
        if (!keys.length) return []
        const use = await readUse(o.home)
        return keys.map(k => standing(k, use, now()))
      } catch { return [] }
    },

    /** Take this key for a run and set aside what it may spend. Everything is asked again: null when it may not be used any more. */
    take: (id: string, r: { computer: ComputerId; by: StartedBy; run: string; usd: number }): Promise<TakenKey | null> => inTurn(async () => {
      try {
        const k = allowed(await readList(o.home), r.computer, r.by).find(x => x.id === id)
        const use = await readUse(o.home)
        if (!k || keyPassed(standing(k, use, now())) || !(r.usd > 0) || !isMoney(r.usd) || use.open[r.run]) return null
        const usd = Math.min(r.usd, k.amountUsd)
        use.open[r.run] = { key: k.id, usd, rev: k.rev }
        await writeUse(o.home, use, now())
        return { id: k.id, name: k.name, key: k.key, usd, ...(k.workspaceId ? { workspaceId: k.workspaceId } : {}) }
      } catch { return null }
    }),

    /** That run is over and cost this (undefined: nobody knows). Said again later with the cost, it is put right. */
    settle: (run: string, cost?: number): Promise<void> => inTurn(async () => {
      const use = await readUse(o.home)
      if (book(use, run, isMoney(cost) ? cost : undefined)) await writeUse(o.home, use, now())
    }),

    /** Runs still counted as going on that no job has any more (this computer stopped in between). */
    settleStrays: (going: ReadonlySet<string>): Promise<void> => inTurn(async () => {
      const use = await readUse(o.home)
      const gone = Object.keys(use.open).filter(run => !going.has(run))
      for (const run of gone) book(use, run, undefined)
      if (gone.length) await writeUse(o.home, use, now())
    }),

    /**
     * How that run ended for its key, told before the run is settled. No credit and a wrong key take it out at once, any other error the
     * KEY_FAILS-th time in a row; one of a busy API lets it rest for a while, and one of the job itself is nothing of the key's. A real answer
     * begins the count again. Returns what is news: the key was in use until now.
     */
    ended: (run: string, e: { error: KeyError | null; answered: boolean }): Promise<{ name: string; is: 'credit' | 'wrong' | 'failing' } | null> => inTurn(async () => {
      if (!e.answered && (e.error === null || e.error === 'job')) return null
      const list = await readList(o.home)
      const at = (await readUse(o.home)).open[run]
      const k = at && list.keys.find(x => x.id === at.key)
      // Another key since, or the owner has said that it is good.
      if (!k || k.rev !== at.rev) return null
      const before = JSON.stringify(k)
      const was = standing(k, emptyUse(), now()).refused
      if (e.answered) delete k.fails
      if (e.error === 'busy') k.restsUntil = now() + REST_MS
      if (e.error === 'error' && !e.answered) k.fails = Math.min(KEY_FAILS, (k.fails ?? 0) + 1)
      const is = e.error === 'credit' || e.error === 'wrong' ? e.error : k.fails === KEY_FAILS ? 'failing' : null
      // The worst of them stands: a wrong key, then one that fails, then no credit, which may come back by itself.
      const worse = is && RANK.indexOf(is) > (was ? RANK.indexOf(was) : -1) ? is : null
      if (worse) k.refused = { is: worse, at: now() }
      if (JSON.stringify(k) !== before) await writeList(o.home, list)
      return worse && { name: k.name, is: worse }
    }),

    /** The list for the owner's page. */
    async view(computers: readonly KeyComputer[]): Promise<ApiKeysAnswer> {
      const base = { max: MAX_KEYS, computers: computers.map(({ id: _id, ...c }) => ({ ...c, agents: false })) }
      let list: KeyList
      try { list = await readList(o.home) } catch { return { ...base, keys: [], problem: { what: 'list', text: 'The list of API keys cannot be read, so no key is used. It is job-credentials/api-keys.json in this app’s folder on this computer: move it away and add your keys again.' } } }
      let use = emptyUse()
      let problem: ApiKeysAnswer['problem']
      if (list.keys.length) try { use = await readUse(o.home) } catch { problem = { what: 'count', text: 'How much of each key was used cannot be read, so no key is used. Begin the count again when you are sure how much of your amounts is left.' } }
      const t = now()
      return {
        ...base,
        computers: computers.map(({ id, ...c }) => ({ ...c, agents: list.agents.includes(id) })),
        keys: list.keys.map(k => {
          const f = figures(k, use, t)
          return {
            ...standing(k, use, t), last4: k.key.slice(-4), useUp: !!k.useUp, runningUsd: f.running, running: f.runs,
            ...(k.workspaceId ? { workspaceId: k.workspaceId } : {}), ...(k.expires ? { expires: k.expires } : {}),
            computers: computers.filter(c => k.computers.includes(c.id)).map(c => c.name),
          }
        }),
        ...(problem ? { problem } : {}),
      }
    },

    /** One change by the owner (the route has checked that it is). */
    change: (c: Exclude<ApiKeyChange, { do: 'move-old' }>, computers: readonly KeyComputer[]): Promise<void> => inTurn(async () => {
      if (c.do === 'recount') return writeUse(o.home, emptyUse(), now())
      const list = await readList(o.home).catch(() => { throw new KeyChangeError('the list of API keys cannot be read, so it was not changed') })
      const there = new Set(computers.map(x => x.id))
      const ids = (names: string[]): ComputerId[] => names.map(n => {
        const at = computers.find(x => x.name === n)
        if (!at) throw new KeyChangeError(`there is no computer called ${n}`)
        return at.id
      })
      const nameOf = (raw: string, self?: string): string => {
        const name = raw.trim().replace(/\s+/g, ' ')
        if (!NAME_RE.test(name)) throw new KeyChangeError('give the key a name: letters, digits and spaces, at most 40')
        if (/sk-ant/i.test(name)) throw new KeyChangeError('that name looks like a key: give it a name of your own')
        if (list.keys.some(k => k.id !== self && k.name.toLowerCase() === name.toLowerCase())) throw new KeyChangeError(`there is a key called ${name} already`)
        return name
      }
      const secret = (raw: string, self?: string): string => {
        const why = newKeyProblem(raw)
        if (why) throw new KeyChangeError(why)
        if (list.keys.some(k => k.id !== self && k.key === raw.trim())) throw new KeyChangeError('that key is in the list already')
        return raw.trim()
      }
      const amount = (v: number): number => { if (!isMoney(v)) throw new KeyChangeError('the amount is a number of dollars, 0 or more'); return v }
      const workspace = (v: string): string => { if (!isWorkspaceId(v)) throw new KeyChangeError('a workspace ID is letters, digits, - and _ (as the Console shows it, wrkspc_…)'); return v }
      const date = (v: unknown) => { if (!isKeyDate(v)) throw new KeyChangeError('the date is a day like 2030-01-31'); return { on: v.on, ...(v.monthly ? { monthly: true as const } : {}) } }
      const byId = (id: string): StoredKey => list.keys.find(k => k.id === id) ?? (() => { throw new KeyChangeError('there is no such key: reload the page') })()

      if (c.do === 'add') {
        if (list.keys.length >= MAX_KEYS) throw new KeyChangeError(`at most ${MAX_KEYS} keys`)
        const k: StoredKey = {
          id: `k-${randomBytes(4).toString('hex')}`, name: nameOf(c.name), key: secret(c.key), amountUsd: amount(c.amountUsd), on: true, computers: ids(c.computers), rev: 0,
          ...(c.workspaceId?.trim() ? { workspaceId: workspace(c.workspaceId.trim()) } : {}), ...(c.expires ? { expires: date(c.expires), ...(c.expires.monthly ? {} : { since: dayOf(now()) }) } : {}), ...(c.useUp ? { useUp: true as const } : {}),
        }
        // The count begins with the first key. Only then: later, a missing one is a lost one.
        if (!list.keys.length) await readUse(o.home).catch(() => writeUse(o.home, emptyUse(), now()))
        list.keys.push(k)
      } else if (c.do === 'change') {
        const k = byId(c.id)
        if (c.name !== undefined) k.name = nameOf(c.name, k.id)
        if (c.key !== undefined) { k.key = secret(c.key, k.id); k.rev++; goodAgain(k) }
        if (c.workspaceId !== undefined) { if (c.workspaceId.trim()) k.workspaceId = workspace(c.workspaceId.trim()); else delete k.workspaceId }
        if (c.amountUsd !== undefined) k.amountUsd = amount(c.amountUsd)
        if (c.expires !== undefined) {
          const next = c.expires ? date(c.expires) : undefined
          // The form sends the date with every change: the same one again is none.
          if (next?.on !== k.expires?.on || next?.monthly !== k.expires?.monthly) {
            const { expires, since, kept } = withDate(now(), k, next)
            for (const [f, v] of Object.entries({ expires, since, kept })) if (v === undefined) delete k[f as 'kept']; else Object.assign(k, { [f]: v })
          }
        }
        if (c.useUp !== undefined) { if (c.useUp) k.useUp = true; else delete k.useUp }
        if (c.on !== undefined) k.on = c.on
        if (c.computers) k.computers = ids(c.computers)
      } else if (c.do === 'order') {
        if (c.ids.length !== list.keys.length || new Set(c.ids).size !== c.ids.length) throw new KeyChangeError('the list changed meanwhile: reload the page')
        list.keys = c.ids.map(byId)
      } else if (c.do === 'remove') {
        byId(c.id)
        list.keys = list.keys.filter(k => k.id !== c.id)
      } else if (c.do === 'good') {
        const k = byId(c.id)
        goodAgain(k)
        k.rev++
      } else {
        const [id] = ids([c.computer])
        list.agents = [...list.agents.filter(x => x !== id), ...(c.on ? [id!] : [])]
      }
      // A computer that is no longer enrolled is not kept in the list.
      list.agents = list.agents.filter(x => there.has(x))
      await writeList(o.home, list)
    }),
  }
}

const desks = new Map<string, KeyDesk>()
/** The desk of this home: one in a process, as its turns are kept there. */
export function apiKeysAt(home: string): KeyDesk {
  let d = desks.get(home)
  if (!d) desks.set(home, d = createKeyDesk({ home }))
  return d
}
