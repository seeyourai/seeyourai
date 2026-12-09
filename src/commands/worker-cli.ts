// `seeyourai worker <verb>` (docs/WORKERS.md). Two sides:
//
//   on the primary, by the owner:  invite <name> | list | revoke <name> | info <name> | update <name> | restart <name> | agent <name> stop|start <agent>
//   on the worker computer:        join <address> --code <code> | status | start | stop | run | leave
//
// Management uses a signed-in dashboard session obtained at the local terminal.

import { authDir, loadAuth } from '../lib/access/auth-store.ts'
import { daemonOwner, type DaemonOwner } from '../lib/access/daemon-proof.ts'
import type { Tailnet } from '../lib/access/host-credential.ts'
import { COMMAND_TIMEOUT_MS, isCommandFinal, type WorkerCommand, type WorkerCommandSpec, type WorkerInfo } from '../lib/jobs/worker-commands.ts'
import { inviteWorker, INVITE_MINUTES } from '../lib/jobs/worker-invite.ts'
import { loadWorkers, revokeWorker, WORKER_NAME_RE } from '../lib/jobs/worker-tokens.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import { SESSION_COOKIE } from './auth-routes.ts'
import type { WorkerServiceStatus } from './job-routes.ts'
import { isWorkerPaused, joinPrimary, leavePrimary, loadPrimary, runWorker, setWorkerPaused, type RunDeps } from './worker-agent.ts'

export interface WorkerServiceBridge {
  start: () => Promise<{ ok: true } | { ok: false; error: string }>
  stop: () => Promise<void>
  status: () => Promise<WorkerServiceStatus | null>
}

export interface WorkerCliDeps {
  home: string
  port?: number
  tailnet: Tailnet
  write: (s: string) => void
  now?: () => number
  /** For `run`: everything else it needs (claude, environment, bots' folders…). */
  run?: Omit<RunDeps, 'home' | 'tailnet'>
  /** Background daemon worker service bridge (join, start, stop, status, leave). */
  service?: WorkerServiceBridge
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  env?: NodeJS.ProcessEnv
  terminal?: { isTTY: boolean; ask: (question: string) => Promise<string> }
  /** Owner check for creating an invite. */
  ownerCheck?: () => Promise<string | null>
}

const USAGE = 'usage: seeyourai worker invite <name> | list | revoke <name> | info <name> | update <name> | restart <name> | agent <name> stop|start <agent> | join <address> --code <code> | status | start | stop | run | leave\n'

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

async function runPrimaryCommand(
  d: WorkerCliDeps, aDir: string, now: () => number, worker: string, spec: WorkerCommandSpec,
): Promise<{ ok: true; command: WorkerCommand } | { ok: false; error: string }> {
  const refused = cliOwnerRefusal(d.env ?? process.env, d.terminal?.isTTY === true, 'manage workers')
  if (refused) return { ok: false, error: refused }
  const port = d.port ?? 4300
  const own = await (d.owner ?? daemonOwner)(port, d.home)
  if (own === 'none') return { ok: false, error: `the dashboard service is not running on port ${port} (run: seeyourai daemon start)` }
  if (own === 'other') return { ok: false, error: `the dashboard on port ${port} belongs to another harness home` }
  const auth = await loadAuth(aDir)
  if (!auth.pinHash && !auth.passwordHash && !auth.recoveryHash) {
    return { ok: false, error: 'CLI worker management requires a dashboard PIN, password or recovery code. You can also manage workers in the signed-in dashboard.' }
  }
  const secret = (await d.terminal!.ask('Your dashboard PIN, password or recovery code: ')).trim()
  if (!secret) return { ok: false, error: 'sign-in cancelled' }
  const base = `http://127.0.0.1:${port}`
  let cookie: string | undefined
  const call = (path: string, data?: object, timeout = 10_000) => (d.fetch ?? fetch)(base + path, {
    redirect: 'error', signal: AbortSignal.timeout(timeout),
    ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }),
    headers: { ...(cookie ? { cookie } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
  })
  try {
    const usePin = auth.pinHash && /^\d{6,}$/.test(secret)
    let login = usePin ? await call('/auth/pin', { pin: secret }) : null
    if (!login?.ok && (auth.passwordHash || auth.recoveryHash)) login = await call('/auth/password', { password: secret, recovery: secret })
    cookie = login?.headers.get('set-cookie')?.split(';')[0]
    if (!login?.ok || !cookie?.startsWith(`${SESSION_COOKIE}=`)) return { ok: false, error: 'dashboard sign-in was refused' }

    const path = `/api/workers/${encodeURIComponent(worker)}`
    const reply = await call(`${path}/${spec.kind}`, spec, spec.kind === 'info' ? 20_000 : 10_000)
    const queued = await reply.json().catch(() => null) as { command?: WorkerCommand; error?: string } | null
    if (!reply.ok || !queued?.command) return { ok: false, error: queued?.error ?? 'could not queue worker command' }
    const deadline = now() + COMMAND_TIMEOUT_MS
    let command = queued.command
    let warned = false
    const reportAudit = () => {
      if (warned || !command.auditWriteFailed) return
      warned = true
      d.write('Warning: worker command audit write failed.\n')
    }
    reportAudit()
    while (!isCommandFinal(command.status)) {
      if (now() >= deadline) return { ok: false, error: `timed out waiting for worker '${worker}'` }
      const polled = await call(`${path}/commands/${command.id}?wait=5`)
      const result = await polled.json().catch(() => null) as { command?: WorkerCommand; error?: string } | null
      if (!polled.ok || !result?.command) return { ok: false, error: result?.error ?? 'could not read worker command' }
      command = result.command
      reportAudit()
    }
    return { ok: true, command }
  } catch {
    return { ok: false, error: 'could not reach the local dashboard' }
  } finally {
    if (cookie?.startsWith(`${SESSION_COOKIE}=`)) await call('/auth/logout', {}).catch(() => {})
  }
}

export async function runWorkerCli(args: string[], d: WorkerCliDeps): Promise<number> {
  const [verb, ...rest] = args
  const aDir = authDir(d.home)
  const now = d.now ?? Date.now
  const env = d.env ?? process.env
  if (env.BOT_NAME && verb && ['invite', 'join', 'leave', 'revoke', 'remove', 'rm'].includes(verb)) {
    d.write(`${cliOwnerRefusal(env, true, 'change worker enrollment')}\n`)
    return 1
  }
  switch (verb) {
    case 'invite': {
      const name = rest[0]
      if (!name || rest.length > 1) { d.write(USAGE); return 1 }
      const why = d.ownerCheck ? await d.ownerCheck() : 'the owner must run this at a terminal'
      if (why) { d.write(why.endsWith('\n') ? why : `${why}\n`); return 1 }
      const r = await inviteWorker({ authDirPath: aDir, name, now: now() })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      d.write([
        `One-time code for the computer '${r.name}' (one use, ${INVITE_MINUTES} minutes):`,
        '',
        `    ${r.code}`,
        '',
        `On ${r.name}, run:`,
        `    seeyourai worker join <this computer's tailnet address>[:port] --code ${r.code}`,
        `then check: seeyourai worker status`,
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
    case 'info': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker info <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      if (!WORKER_NAME_RE.test(name)) { d.write(`seeyourai: bad worker name '${raw}'\n`); return 1 }
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'info' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: ${r.command.error ?? 'info failed'}\n`); return 1 }
      const i = r.command.result as WorkerInfo
      const harnesses = (Object.entries(i.harnesses) as [string, boolean][]).filter(([, ok]) => ok).map(([k]) => k === 'antigravity' ? 'agy' : k)
      const agents = i.agents.map(a => `${a.name} (${a.status.toLowerCase()})`)
      d.write([
        `Worker: ${name}`,
        `Version: v${i.version}`,
        `OS: ${i.os.platform} ${i.os.release} (${i.os.arch})`,
        `CPU: ${i.cpuCores} cores`,
        `Memory: ${fmtBytes(i.memory.freeBytes)} free / ${fmtBytes(i.memory.totalBytes)} total`,
        `Disk: ${i.disk ? `${fmtBytes(i.disk.freeBytes)} free / ${fmtBytes(i.disk.totalBytes)} total` : 'unknown'}`,
        `Uptime: ${fmtUptime(i.uptimeSec)}`,
        `Harnesses: ${harnesses.length ? harnesses.join(', ') : 'none'}`,
        `Agents: ${agents.length ? agents.join(', ') : 'none'}`,
        '',
      ].join('\n'))
      return 0
    }
    case 'update': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker update <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'update' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: update on '${name}' failed: ${r.command.error ?? 'unknown error'}\n`); return 1 }
      const res = (r.command.result ?? {}) as { oldVersion?: string; newVersion?: string; updated?: boolean; summary?: string }
      if (res.oldVersion && res.newVersion) {
        d.write(res.updated === false
          ? `${name}: already up to date (v${res.newVersion}).\n`
          : `Updated ${name}: v${res.oldVersion} → v${res.newVersion}.\n`)
      } else {
        d.write(`Updated ${name}: ${res.summary ?? 'done'}.\n`)
      }
      return 0
    }
    case 'restart': {
      const raw = rest[0]
      if (!raw || rest.length > 1) { d.write('usage: seeyourai worker restart <name>\n'); return 1 }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'restart' })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: restart on '${name}' failed: ${r.command.error ?? 'unknown error'}\n`); return 1 }
      d.write(`Restarted dashboard service on '${name}'.\n`)
      return 0
    }
    case 'agent': {
      const [raw, action, agent] = rest
      if (!raw || (action !== 'start' && action !== 'stop') || !agent || rest.length !== 3) {
        d.write('usage: seeyourai worker agent <name> stop|start <agent>\n')
        return 1
      }
      const name = raw.trim().toLowerCase()
      const r = await runPrimaryCommand(d, aDir, now, name, { kind: 'agent', agent, action })
      if (!r.ok) { d.write(`seeyourai: ${r.error}\n`); return 1 }
      if (r.command.status === 'failed') { d.write(`seeyourai: ${action} '${agent}' on '${name}' failed: ${r.command.error ?? 'unknown error'}\n`); return 1 }
      const res = (r.command.result ?? {}) as { did?: string[] }
      d.write((res.did?.length ? res.did.join('\n') : `${action} '${agent}' on '${name}': done.`) + '\n')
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
      const left = await leavePrimary(d.home)
      await d.service?.stop()
      d.write(left ? 'Left. This computer takes no more jobs (on the primary, also run: seeyourai worker revoke <name>).\n' : 'This computer has not joined a primary.\n')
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
