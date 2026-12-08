// `seeyourai worker <verb>` (docs/WORKERS.md). Two sides:
//
//   on the primary, by the owner:  invite <name> | list | revoke <name>     (file edits; no daemon needed)
//   on the worker computer:        join <address> --code <code> | status | start | stop | run | leave
//
// Invite and revoke are the owner's: they change who this computer trusts. They edit
// <home>/auth/workers.json directly, which the daemon re-reads on every call.

import { authDir } from '../lib/access/auth-store.ts'
import type { Tailnet } from '../lib/access/host-credential.ts'
import { inviteWorker, INVITE_MINUTES } from '../lib/jobs/worker-invite.ts'
import { loadWorkers, revokeWorker } from '../lib/jobs/worker-tokens.ts'
import type { WorkerServiceStatus } from './job-routes.ts'
import { isWorkerPaused, joinPrimary, leavePrimary, loadPrimary, runWorker, setWorkerPaused, type RunDeps } from './worker-agent.ts'

export interface WorkerServiceBridge {
  start: () => Promise<{ ok: true } | { ok: false; error: string }>
  stop: () => Promise<void>
  status: () => Promise<WorkerServiceStatus | null>
}

export interface WorkerCliDeps {
  home: string
  tailnet: Tailnet
  write: (s: string) => void
  now?: () => number
  /** For `run`: everything else it needs (claude, environment, bots' folders…). */
  run?: Omit<RunDeps, 'home' | 'tailnet'>
  /** Background daemon worker service bridge (join, start, stop, status, leave). */
  service?: WorkerServiceBridge
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
}

const USAGE = 'usage: seeyourai worker invite <name> | list | revoke <name> | join <address> --code <code> | status | start | stop | run | leave\n'

export async function runWorkerCli(args: string[], d: WorkerCliDeps): Promise<number> {
  const [verb, ...rest] = args
  const aDir = authDir(d.home)
  const now = d.now ?? Date.now
  switch (verb) {
    case 'invite': {
      const name = rest[0]
      if (!name || rest.length > 1) { d.write(USAGE); return 1 }
      const r = await inviteWorker({ authDirPath: aDir, name, now: now() })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write([
        `One-time code for the computer '${r.name}' (one use, ${INVITE_MINUTES} minutes):`,
        '',
        `    ${r.code}`,
        '',
        `On ${r.name}, run:`,
        `    seeyourai worker join <this computer's tailnet address>[:port] --code ${r.code}`,
        `then: seeyourai worker run`,
        ...r.warnings.map(w => `\nWarning: ${w}`),
        '',
      ].join('\n'))
      return 0
    }
    case 'list': case 'ls': case undefined: {
      const f = await loadWorkers(aDir)
      const mine = await loadPrimary(d.home)
      const lines: string[] = []
      if (mine) lines.push(`This computer is worker '${mine.name}' of ${mine.url}.`)
      if (f.workers.length) lines.push('Workers of this computer:', ...f.workers.map(w => `  ${w.name}  since ${new Date(w.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`))
      const open = f.invites.filter(i => i.expiresAt > now())
      if (open.length) lines.push('Open invites:', ...open.map(i => `  ${i.name}  until ${new Date(i.expiresAt).toISOString().slice(11, 16)} UTC`))
      d.write((lines.length ? lines.join('\n') : 'No workers. Add one: seeyourai worker invite <name>') + '\n')
      return 0
    }
    case 'revoke': case 'remove': case 'rm': {
      const name = rest[0]
      if (!name || rest.length > 1) { d.write(USAGE); return 1 }
      if (!(await revokeWorker(aDir, name.trim().toLowerCase()))) { d.write(`seeyourai: no worker or invite called '${name}' (seeyourai worker list)\n`); return 1 }
      d.write(`Revoked '${name}'. Its next call is refused and it stops; a job it was running ends as failed (worker revoked).\n`)
      return 0
    }
    case 'join': {
      const i = rest.indexOf('--code')
      const code = i >= 0 ? rest[i + 1] : undefined
      const pos = rest.filter((_, k) => k !== i && k !== i + 1)
      if (!code || pos.length !== 1) { d.write('usage: seeyourai worker join <address> --code <code>\n'); return 1 }
      const r = await joinPrimary(pos[0]!, code, { home: d.home, tailnet: d.tailnet, fetch: d.fetch, now })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write(r.text)
      if (d.service) {
        const s = await d.service.start()
        if (s.ok) d.write('Worker service started (taking jobs in the background).\n')
        else d.write(`Warning: ${s.error}\n`)
      }
      return 0
    }
    case 'status': {
      const primary = await loadPrimary(d.home)
      if (!primary) {
        d.write('Not joined to a primary. Join one: seeyourai worker join <address> --code <code>\n')
        return 0
      }
      const paused = await isWorkerPaused(d.home)
      const svc = d.service ? await d.service.status() : null
      const state = svc
        ? (svc.running ? 'running' : paused ? 'paused' : 'stopped') + (svc.lastError ? ` (${svc.lastError})` : '')
        : (paused ? 'paused (dashboard service is not running)' : 'not running (dashboard service is not running)')
      d.write([
        `Joined to: ${primary.url} as '${primary.name}'`,
        `Service: ${state}`,
        `Current job: ${svc?.currentJob ?? 'none'}`,
        '',
      ].join('\n'))
      return 0
    }
    case 'stop': {
      const primary = await loadPrimary(d.home)
      if (!primary) { d.write('This computer has not joined a primary.\n'); return 0 }
      await setWorkerPaused(d.home, true)
      await d.service?.stop()
      d.write('Paused. This computer will not take new jobs until: seeyourai worker start\n')
      return 0
    }
    case 'start': {
      const primary = await loadPrimary(d.home)
      if (!primary) { d.write('seeyourai: this computer has not joined a primary: seeyourai worker join <address> --code <code>\n'); return 1 }
      await setWorkerPaused(d.home, false)
      if (d.service) {
        const s = await d.service.start()
        if (!s.ok) { d.write(`seeyourai: ${s.error}\n`); return 1 }
      }
      d.write(`Started worker '${primary.name}' (taking jobs from ${primary.url}).\n`)
      return 0
    }
    case 'leave': {
      await d.service?.stop()
      d.write((await leavePrimary(d.home)) ? 'Left. This computer takes no more jobs (on the primary, also run: seeyourai worker revoke <name>).\n' : 'This computer has not joined a primary.\n')
      return 0
    }
    case 'run': {
      if (!d.run) { d.write('seeyourai: worker run is not available here\n'); return 1 }
      const r = await runWorker({ ...d.run, home: d.home, tailnet: d.tailnet })
      if ('error' in r) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write(r.stopped === 'revoked' ? 'This worker was revoked by its primary; stopped.\n' : 'Stopped.\n')
      return r.stopped === 'revoked' ? 3 : 0
    }
  }
  d.write(USAGE)
  return 1
}
