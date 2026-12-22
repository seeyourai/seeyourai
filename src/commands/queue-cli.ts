// `seeyourai queue <verb>`: work an agent's ready cards through the night, within a budget (docs/WORKERS.md).
//
//   work [--bot NAME] [--slots N] [--window now|overnight|always|HH:MM-HH:MM] [--max-jobs N] [--max-hours H] [--max-usd X] [--stop-at-plan P]
//   status [--bot NAME]      stop
//
// Starting is the owner's hand (it signs in at this terminal, like starting a job on this computer); status and stop go
// straight to this home's own dashboard on loopback. It never starts a daemon.

import { busyDaemon, callBroke, type DaemonOwner, daemonOwner } from '../access/index.ts'
import { DAY_FROM, planWords, type QueueRun, type QueueStatus, windowWords } from '../workers/index.ts'

export interface QueueCliDeps {
  home: string
  port: number
  env: Record<string, string | undefined>
  write: (s: string) => void
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  /** Start a run as the owner signed in at this terminal. */
  startAsOwner?: (body: object) => Promise<{ ok: true; run: QueueRun } | { ok: false; error: string }>
}

class Stop extends Error {}

const VALUE_FLAGS: Record<string, string> = {
  bot: 'bot', slots: 'slots', window: 'window', 'max-jobs': 'maxJobs', 'max-hours': 'maxHours', 'max-usd': 'maxUsd', 'stop-at-plan': 'stopAtPlan',
}

/** The flags as the body the dashboard takes: numbers stay as typed (the dashboard checks them and says what is wrong). */
export function queueBody(args: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    const key = a.startsWith('--') ? VALUE_FLAGS[a.slice(2)] : undefined
    if (!key) throw new Stop(a.startsWith('--') ? `unknown option '${a}'` : `unexpected '${a}'`)
    const v = args[++i]
    if (v === undefined) throw new Stop(`${a} needs a value`)
    out[key] = v
  }
  return out
}

export async function runQueueCli(args: string[], d: QueueCliDeps): Promise<number> {
  try {
    return await dispatch(args, d)
  } catch (e) {
    if (!(e instanceof Stop)) throw e
    d.write(`seeyourai queue: ${e.message}\n`)
    return 1
  }
}

async function dispatch(args: string[], d: QueueCliDeps): Promise<number> {
  const [verb, ...rest] = args
  if (verb === 'work') {
    const body = queueBody(rest)
    if (!d.startAsOwner) throw new Stop('starting the queue is for the owner: run this at your own terminal')
    const r = await d.startAsOwner(body)
    if (!r.ok) throw new Stop(r.error)
    const o = r.run.options
    const always = o.window.kind === 'always'
    const aDay = always ? ' a day' : ''
    d.write(`Working the queue for ${o.bot}${always ? ' until you stop it' : ''}: ${o.slots} at once, ${always ? '' : `window ${windowWords(o.window)}, `}at most ${o.maxJobs} jobs${aDay}${o.maxHours ? `, ${o.maxHours} h` : ''}, $${o.maxUsd} of API key${aDay}, stop at ${o.stopAtPlan}% of the weekly plan.\n`)
    d.write(`Only cards labelled ready, in To Do and not assigned to you are taken. ${always ? `A day starts at ${DAY_FROM}; you hear once a day then, when something ran. Stop: seeyourai queue stop.` : 'You hear once, in the morning.'} Check: seeyourai queue status\n`)
    return 0
  }
  if (verb === 'status' || verb === undefined || verb === 'stop') {
    const api = await client(d)
    if (verb === 'stop') {
      await api('POST', '/api/queue/stop', {})
      d.write('Stopping: no new card is taken; running jobs finish and you get the summary.\n')
      return 0
    }
    const f = queueBody(rest)
    const s = (await api('GET', `/api/queue${f.bot ? `?bot=${encodeURIComponent(f.bot)}` : ''}`)) as unknown as QueueStatus
    d.write(`${s.words}\n`)
    if (s.run && s.run.state !== 'ended') for (const j of s.run.jobs) d.write(`  ${j.card}  job ${j.id}\n`)
    if (s.ready !== undefined) d.write(`${s.ready} ready card${s.ready === 1 ? '' : 's'} on the board.\n`)
    // A dashboard on an older version sends the one number only.
    d.write(s.plans?.some(p => p.used !== null) ? `Weekly plan used: ${planWords(s.plans)}.\n` : s.plan === null ? 'Weekly plan: not known.\n' : `Weekly plan used: ${Math.round(s.plan)}%.\n`)
    return 0
  }
  throw new Stop(`unknown verb '${verb}' (work|status|stop)`)
}

type Api = (method: string, path: string, body?: unknown) => Promise<Record<string, unknown>>

async function client(d: QueueCliDeps): Promise<Api> {
  const owner = await (d.owner ?? daemonOwner)(d.port, d.home)
  if (owner !== 'ours') {
    throw new Stop(owner === 'none'
      ? `the dashboard of this home is not running on port ${d.port} (seeyourai daemon start)`
      : owner === 'busy' ? busyDaemon(d.port)
      : `the dashboard on port ${d.port} is not this home's (${d.home}); set SEEYOURAI_PORT to this home's port`)
  }
  const f = d.fetch ?? fetch
  return async (method, path, body) => {
    const res = await f(`http://127.0.0.1:${d.port}${path}`, {
      method, redirect: 'manual',
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }).catch((e: unknown) => { throw new Stop(callBroke(d.port, method, path, e)) })
    const b = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok || !b) throw new Stop(String(b?.error ?? `the dashboard answered ${res.status}`))
    return b
  }
}
