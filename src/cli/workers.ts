// `seeyourai worker` and `seeyourai job`: worker computers and the one-off jobs they run
// (docs/WORKERS.md). Neither starts or restarts the dashboard service: `worker` edits files or
// talks to another computer, and `job` talks only to this home's own running daemon.

import { toolDirs } from '../lib/system/tool-dirs.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { authDir, busyDaemon, daemonOwner, localTailnet } from '../access/index.ts'
import { asOwner, detectJobSandbox, runJobCli, runTierCli, runWorkerCli, sentLine, type WorkerServiceBridge, type WorkerServiceStatus } from '../workers/app.ts'
import { client as jobClient, type Job, type QueueRun } from '../workers/index.ts'
import { type Instance } from '../instances/index.ts'
import { botRefs } from '../agents/index.ts'
import { ownerAtTerminal } from '../access/app.ts'
import { cliOwnerTerminal, ownerCheckAt } from './owner-terminal.ts'
import { ensureDaemonRunning } from '../service/app.ts'
import { runBrainCli, runLearnCli } from '../brain-care/app.ts'
import { callBrain, isApiCall, runBrainApiCli, runBrainMcp } from '../brain-api/index.ts'
import { BRAIN_LINK_VERBS, runBrainLinkCli } from '../commands/brain-link-cli.ts'
import { runQueueCli } from '../commands/queue-cli.ts'
import { createInstanceService, runInstanceCli } from '../instances/app.ts'
import { DAEMON_PORT, SEEYOURAI_HOME, SELF_RUN } from './context.ts'
import { askHidden, atTerminal } from './prompt.ts'
import type { Command } from './command.ts'

/** Bots' folders this computer has, under this home and the default one: a job may not read them, and cleanup never touches them. */
async function botDirsHere(): Promise<string[]> {
  const homes = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? [SEEYOURAI_HOME] : [...new Set([SEEYOURAI_HOME, join(homedir(), '.seeyourai')])]
  const dirs: string[] = []
  for (const h of homes) for (const r of await botRefs({ seeyouraiHome: h, includeDeclared: true }).catch(() => [])) dirs.push(r.dir)
  return [...new Set(dirs)]
}

function localWorkerService(): WorkerServiceBridge {
  const base = `http://127.0.0.1:${DAEMON_PORT}/api/worker-service`
  return {
    start: async () => {
      const owner = await daemonOwner(DAEMON_PORT, SEEYOURAI_HOME)
      if (owner === 'other') return { ok: false, error: `the dashboard on port ${DAEMON_PORT} is not this home's (${SEEYOURAI_HOME}); set SEEYOURAI_PORT` }
      // Up, only slow: starting another one would not help.
      if (owner === 'busy') return { ok: false, error: busyDaemon(DAEMON_PORT) }
      if (owner === 'ours') {
        const res = await fetch(`${base}/start`, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch(() => null)
        if (!res) return { ok: false, error: `could not reach the dashboard on port ${DAEMON_PORT}` }
        const b = (await res.json().catch(() => null)) as { error?: string } | null
        return res.ok ? { ok: true } : { ok: false, error: b?.error ?? `dashboard answered ${res.status}` }
      }
      const outcome = await ensureDaemonRunning({ port: DAEMON_PORT, selfRun: SELF_RUN, home: SEEYOURAI_HOME })
      if (outcome === 'running' || outcome === 'started' || outcome === 'spawned-detached') return { ok: true }
      return { ok: false, error: `could not start the dashboard service (${outcome}); run: seeyourai daemon start` }
    },
    stop: async () => {
      if ((await daemonOwner(DAEMON_PORT, SEEYOURAI_HOME)) !== 'ours') return
      await fetch(`${base}/stop`, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch(() => {})
    },
    status: async () => {
      if ((await daemonOwner(DAEMON_PORT, SEEYOURAI_HOME)) !== 'ours') return null
      const res = await fetch(base, { redirect: 'manual', signal: AbortSignal.timeout(5_000) }).catch(() => null)
      if (!res?.ok) return null
      return (await res.json().catch(() => null)) as WorkerServiceStatus | null
    },
  }
}

/** What `worker` does (its words and help: ./table/workers.ts). */
export const worker: Command['run'] = async args => {
  const controller = new AbortController()
  if (args[0] === 'run') for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => controller.abort())
  const claude = Bun.which('claude')
  const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
  const code = await runWorkerCli(args, {
    home: SEEYOURAI_HOME,
    port: DAEMON_PORT,
    tailnet: localTailnet,
    write: s => process.stdout.write(s),
    terminal,
    ownerCheck: action => ownerAtTerminal({ seeyouraiHome: SEEYOURAI_HOME }, cliOwnerTerminal(), action),
    service: localWorkerService(),
    has: cmd => Bun.which(cmd, { PATH: [process.env.PATH ?? '', ...toolDirs()].join(':') }) !== null,
    sandboxState: async () => (await detectJobSandbox()).state,
    run: args[0] === 'run' ? {
      claudeBin: claude ?? 'claude',
      env: process.env,
      userHome: homedir(),
      botDirs: await botDirsHere(),
      signal: controller.signal,
      log: l => process.stderr.write(`worker: ${l}\n`),
    } : undefined,
  })
  if (code) process.exitCode = code
}

/** What `job` does (its words and help: ./table/workers.ts). */
export const job: Command['run'] = async args => {
  const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
  const code = await runJobCli(args, {
    home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s), writeErr: s => process.stderr.write(s),
    // Jobs on this computer: the owner signs in here, at the terminal (the same sign-in `worker local` uses).
    createAsOwner: async body => {
      const r = await asOwner<{ ok: true; job: Job } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), 'start a job on this computer', async call => {
        const res = await call('/api/jobs', body)
        const b = await res.json().catch(() => null) as { job?: Job; error?: string } | null
        return res.ok && b?.job ? { ok: true, job: b.job } : { ok: false, error: b?.error ?? `the dashboard answered ${res.status}` }
      })
      return r.ok ? r.value : r
    },
    // A person at the terminal steers, answers and cancels as the owner, signed in here (an agent names itself instead).
    asOwnerCall: async (what, path, body) => {
      const r = await asOwner<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), what, async call => {
        const res = await call(path, body)
        const b = await res.json().catch(() => null) as Record<string, unknown> | null
        return res.ok && b ? { ok: true as const, body: b } : { ok: false as const, error: typeof b?.error === 'string' ? b.error : `the dashboard answered ${res.status}` }
      })
      return r.ok ? r.value : r
    },
  })
  if (code) process.exitCode = code
}

/** What `brain` does (its words and help: ./table/workers.ts). */
export const brain: Command['run'] = async args => {
  if (isApiCall(args)) {
    // The read functions are the daemon's: started if it is down, an error with the reason if it cannot be. remember and learn run here.
    const code = await runBrainApiCli(args, {
      caller: { home: SEEYOURAI_HOME, env: process.env }, write: s => process.stdout.write(s),
      remote: (name, raw) => callBrain(name, raw, { home: SEEYOURAI_HOME, env: process.env, ensure: () => ensureDaemonRunning({ port: DAEMON_PORT, selfRun: SELF_RUN, home: SEEYOURAI_HOME }) }),
    })
    if (code) process.exitCode = code
    return
  }
  if ((BRAIN_LINK_VERBS as readonly string[]).includes(args[0] ?? '')) {
    const code = await runBrainLinkCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s), atTerminal: atTerminal(), ownerCheck: ownerCheckAt(SEEYOURAI_HOME, cliOwnerTerminal()) })
    if (code) process.exitCode = code
    return
  }
  const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
  const code = await runBrainCli(args, {
    home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s),
    // A stale change taken anyway is the owner's hand: signed in at this terminal.
    forceAsOwner: async (agent, id, contentHash) => {
      const r = await asOwner<{ ok: true; path: string; say?: string } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), 'accept a stale change', async call => {
        const res = await call(`/api/brain-changes/${encodeURIComponent(id)}/accept`, { bot: agent, force: true, contentHash })
        const b = await res.json().catch(() => null) as { path?: string; say?: string; error?: string } | null
        return res.ok && b?.path ? { ok: true, path: b.path, ...(b.say ? { say: b.say } : {}) } : { ok: false, error: b?.error ?? `the dashboard answered ${res.status}` }
      })
      return r.ok ? r.value : r
    },
  })
  if (code) process.exitCode = code
}

/** `internal brain-mcp`: the brain functions as an MCP server on stdio, for a program whose sandbox blocks the brain socket (Codex). */
export const brainMcp = (agent?: string): Promise<void> => runBrainMcp({
  home: SEEYOURAI_HOME, env: process.env, ...(agent ? { agent } : {}),
  ensure: () => ensureDaemonRunning({ port: DAEMON_PORT, selfRun: SELF_RUN, home: SEEYOURAI_HOME }),
})

/** What `learn` does (its words and help: ./table/workers.ts). */
export const learn: Command['run'] = async args => {
  const code = await runLearnCli(args, { home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
  if (code) process.exitCode = code
}

/** What `queue` does (its words and help: ./table/workers.ts). */
export const queue: Command['run'] = async args => {
  const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
  const code = await runQueueCli(args, {
    home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, write: s => process.stdout.write(s),
    // Starting is the owner's hand: signed in at this terminal, the same sign-in a job on this computer uses.
    startAsOwner: async body => {
      const r = await asOwner<{ ok: true; run: QueueRun } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), 'work the queue', async call => {
        const res = await call('/api/queue/work', body)
        const b = await res.json().catch(() => null) as { run?: QueueRun; error?: string } | null
        return res.ok && b?.run ? { ok: true, run: b.run } : { ok: false, error: b?.error ?? `the dashboard answered ${res.status}` }
      })
      return r.ok ? r.value : r
    },
  })
  if (code) process.exitCode = code
}

/** What `instance` does (its words and help: ./table/workers.ts). */
export const instance: Command['run'] = async args => {
  const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
  // An instance on a worker is started and ended through this computer's dashboard service (it holds the jobs), as the owner signed in here.
  const viaDaemon = <T,>(what: string, path: string, body: object, pick: (b: Record<string, unknown>) => T) => asOwner<{ ok: true; value: T } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), what, async call => {
    const res = await call(path, body)
    const b = await res.json().catch(() => null) as Record<string, unknown> | null
    return res.ok && b ? { ok: true as const, value: pick(b) } : { ok: false as const, error: typeof b?.error === 'string' ? b.error : `the dashboard answered ${res.status}` }
  })
  // An agent starting or ending a copy of ITSELF calls this computer's dashboard on loopback, naming itself: no sign-in (the dashboard decides).
  const asAgent = async (path: string, body: object): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }> => {
    try {
      const api = await jobClient({ home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
      return { ok: true, body: await api('POST', path, body) }
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
  }
  const code = await runInstanceCli(args, {
    startRemoteAsAgent: async body => { const r = await asAgent('/api/instances', body); return r.ok ? { ok: true as const, instance: r.body.instance as Instance } : r },
    endRemoteAsAgent: async (id, bot) => { const r = await asAgent(`/api/instances/${encodeURIComponent(id)}/end`, { bot }); return r.ok ? { ok: true as const } : r },
    place: async () => {
      try {
        const api = await jobClient({ home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: () => {} })
        const p = await api('POST', '/api/jobs/placement', { startNow: true }) as unknown as { ok: boolean; computer: string; local: boolean; skipped?: string[]; why?: string }
        // This computer was picked because a worker cannot run jobs: say which, and why the clone is here.
        return p.ok ? { computer: p.computer, local: p.local, line: p.local && p.skipped?.length ? `${p.skipped.join('; ')}, so this clone runs here` : p.local ? '' : sentLine(p as never) } : { refused: p.why ?? 'no computer can take it' }
      } catch { return null }
    },
    home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s), service: createInstanceService({ home: SEEYOURAI_HOME }),
    startRemoteAsOwner: async body => { const r = await viaDaemon('start an instance on a worker', '/api/instances', body, b => b.instance as Instance); return r.ok ? (r.value.ok ? { ok: true as const, instance: r.value.value } : r.value) : r },
    endRemoteAsOwner: async id => { const r = await viaDaemon('end an instance', `/api/instances/${encodeURIComponent(id)}/end`, { via: 'cli' }, () => true); return r.ok ? (r.value.ok ? { ok: true as const } : r.value) : r },
  })
  if (code) process.exitCode = code
}

/** What `tier` does (its words and help: ./table/workers.ts). */
export const tier: Command['run'] = async args => {
  const code = await runTierCli(args, { home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
  if (code) process.exitCode = code
}
