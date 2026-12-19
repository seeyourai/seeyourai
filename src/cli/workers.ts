// `seeyourai worker` and `seeyourai job`: worker computers and the one-off jobs they run
// (docs/WORKERS.md). Neither starts or restarts the dashboard service: `worker` edits files or
// talks to another computer, and `job` talks only to this home's own running daemon.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../lib/access/auth-store.ts'
import type { Job } from '../lib/jobs/job-store.ts'
import type { Instance } from '../lib/jobs/instance.ts'
import { busyDaemon, daemonOwner } from '../lib/access/daemon-proof.ts'
import { localTailnet } from '../lib/access/host-credential.ts'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { ownerAtTerminal } from '../commands/auth.ts'
import { cliOwnerTerminal } from './owner-terminal.ts'
import { ensureDaemonRunning } from '../commands/daemon-service.ts'
import type { WorkerServiceStatus } from '../commands/job-routes.ts'
import { client as jobClient, runJobCli } from '../commands/job-cli.ts'
import { sentLine } from '../lib/jobs/placement.ts'
import { runTierCli } from '../commands/tier-cli.ts'
import { runBrainCli } from '../commands/brain-changes-cli.ts'
import { BRAIN_LINK_VERBS, runBrainLinkCli } from '../commands/brain-link-cli.ts'
import { runLearnCli } from '../commands/learn-cli.ts'
import { runQueueCli } from '../commands/queue-cli.ts'
import { runInstanceCli } from '../commands/instance-cli.ts'
import { createInstanceService } from '../commands/instances.ts'
import type { QueueRun } from '../lib/jobs/work-queue.ts'
import { asOwner, runWorkerCli, type WorkerServiceBridge } from '../commands/worker-cli.ts'
import { detectJobSandbox } from '../lib/jobs/job-sandbox-apparmor.ts'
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

const worker: Command = {
  name: 'worker',
  startsDaemon: false,
  help: [
    '  seeyourai worker VERB   workers run one-off jobs for this computer',
    '     A worker is another of your computers that runs jobs for this one.',
    '     "(owner)" = only you, signed in at this computer\'s terminal; an agent',
    '     is refused. Reading (list, status, local) is open to everyone here.',
    '   Enrol (run on this computer, then on the worker)',
    '  seeyourai worker invite NAME [--address HOST]   (owner) a one-time join code',
    '     for another computer, good for 1 hour; needs: seeyourai auth require on',
    '  seeyourai worker join   on the worker: asks for the primary and the code,',
    '     joins it and starts taking jobs',
    '  seeyourai worker join PRIMARY CODE   the same in one line (from Add worker)',
    "  seeyourai worker join 'LINK'   the same from a link (pinned https; quote it)",
    '  seeyourai worker slots NAME [N]   (owner) how many jobs a worker runs at once,',
    '     1-10 (default: Auto, by memory, CPU and free disk, up to 10)',
    '  seeyourai worker approve NAME   (owner) let in the computer on another',
    "     person's Tailscale account that asked to join as NAME (that one machine)",
    '  seeyourai worker revoke NAME   (owner) stop a worker, or an unused invite',
    '   Manage (run on this computer)',
    '  seeyourai worker list   each worker: connected or last seen, its job,',
    '     version and harnesses. "last seen" is when the worker last reported in',
    '     to this computer (status report or job heartbeat); connected = within',
    '     the last minute.',
    "  seeyourai worker info NAME   (owner) a worker's version, OS, hardware,",
    '     harnesses and agents',
    '  seeyourai worker inspect NAME   (owner) a worker\'s health, read-only:',
    '     version and self-check, free disk, whether a job runs, uptime, agents',
    '     and the last lines of its manage log (secrets redacted)',
    '  seeyourai worker update NAME   (owner) update a worker to the newest release',
    '  seeyourai worker auto-update [on|off]   workers follow this computer\'s',
    '     release once idle (on by default; changing it is for the owner)',
    "  seeyourai worker restart NAME   (owner) restart a worker's dashboard service",
    '  seeyourai worker agent NAME stop|start AGENT   (owner) stop or start an',
    '     agent on a worker',
    '   This computer (no second computer needed)',
    '  seeyourai worker local [status | on [--max N] | off]   let this computer run',
    '     jobs itself (off by default; on and off are for the owner). Then:',
    '     seeyourai job run --on this-computer "PROMPT"',
    '   On a worker',
    '  seeyourai worker status | start | stop | leave   check, resume, pause, or',
    '     leave the primary',
    '  seeyourai worker sandbox install | uninstall   Linux, Ubuntu with',
    "     AppArmor: let jobs run Claude Code's Bash sandbox (prints the root",
    '     script; at a terminal runs it with sudo, asks for your password)',
    '  seeyourai worker run   run the worker loop in the foreground (debugging)',
  ],
  run: async args => {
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
  },
}

const job: Command = {
  name: 'job',
  startsDaemon: false,
  help: [
    '  seeyourai job VERB   hand a one-off job to a worker, or to this computer',
    '     Exit codes of run and logs --follow: done 0, failed 1, cancelled 130.',
    '   Start',
    '  seeyourai job run [--on WORKER] [--repo URL [--ref REF]] [--card ID]',
    '    [--bot NAME] [--harness claude|antigravity|grok|codex|ollama]',
    '    [--model M | --tier frontier|flagship|workhorse|small|local]',
    '    [--runner claude-code|agent-sdk] [--memory a,b|none]',
    '    [--timeout 30m] [--queue-timeout 3h] [--detach] ["PROMPT"]',
    '     Everything is optional. Leave out --on and the router picks a connected',
    '     worker (least busy, has the tool), else this computer, and says why.',
    '     --repo takes a hosted repo you can read (https or ssh), never file:// or',
    '     a local path. --timeout is 90s, 30m or 2h; the most is 2h. --detach',
    '     prints the job id and returns; without it run follows the job (Ctrl-C',
    '     detaches, exit 130, the job keeps running). A job no worker takes in',
    '     --queue-timeout (default and most 3h) ends failed.',
    '     `job status ID` shows what you gave and what defaulted.',
    '     --web (yours only) gives the job web search; --needs browser runs it',
    '     only on a computer that reports a usable headless browser.',
    '  seeyourai job package AGENT [--card ID] [--memory a,b]   list what a job',
    '     would be sent of the agent (instructions, skills, card, notes), no send',
    '   Follow',
    '  seeyourai job list [--card ID]   recent jobs, newest first',
    '  seeyourai job key workspace <id> | --clear',
    '     the workspace id sent with the jobs key (an organization key needs it)',
    '  seeyourai job repos list|allow URL|remove URL',
    '     repos trusted to install (anyone lists; only you change it)',
    '  seeyourai job status ID   state, who it runs on, open questions, commits',
    '  seeyourai job logs ID [--follow]   its events and result; --follow waits',
    '   Steer',
    '  seeyourai job say ID "TEXT"   steer a running job; it lands at the job\'s',
    '     next turn (only the agent that started it, or the owner)',
    '  seeyourai job answer ID "TEXT" [--question q1]   answer a blocked job\'s',
    '     question; the job carries on',
    '  seeyourai job cancel ID   stop a job',
    '   Results',
    '  seeyourai job fetch ID [--into DIR]   bring a --repo job\'s commits back as',
    '     branch job/ID in your own checkout (hooks off; main and your current',
    '     branch untouched); review and push with your own login',
    '  seeyourai job fetch ID --files DIR   copy the files a job brought back',
    '     (a video, screenshots, a zip) into DIR; nothing there is overwritten',
  ],
  run: async args => {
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
  },
}

const brain: Command = {
  name: 'brain',
  startsDaemon: false,
  help: [
    '  seeyourai brain changes list|show <c-id>|accept <c-id>|decline <c-id> --reason "..."|quarantine|promote <c-id> (owner only, from the dashboard)|drop <c-id>  [--agent NAME]   what jobs proposed for the agent\'s brain: only the agent (or you) accepts; never from a job',
    '  seeyourai brain link <agent> --to claude|openclaw|hermes|<skills folder> | unlink <agent> [--to ...] | links   use an agent\'s brain from another tool on this computer: one generated skill, no copy; off by default (docs/BRAIN.md)',
    '  seeyourai brain search <agent> "<words>" [--json] | notes <agent> | read <agent> <note> | suggest <agent> --title NAME --text "..." [--why "..."]   what that skill runs: only for a linked agent; a suggestion is held for you to keep or drop',
  ],
  run: async args => {
    if ((BRAIN_LINK_VERBS as readonly string[]).includes(args[0] ?? '')) {
      const code = await runBrainLinkCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s), atTerminal: atTerminal() })
      if (code) process.exitCode = code
      return
    }
    const terminal = { isTTY: process.stdin.isTTY === true && process.stdout.isTTY === true, ask: askHidden }
    const code = await runBrainCli(args, {
      home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s),
      // A stale change taken anyway is the owner's hand: signed in at this terminal.
      forceAsOwner: async (agent, id) => {
        const r = await asOwner<{ ok: true; path: string } | { ok: false; error: string }>({ home: SEEYOURAI_HOME, port: DAEMON_PORT, tailnet: localTailnet, write: s => process.stdout.write(s), terminal }, authDir(SEEYOURAI_HOME), 'accept a stale change', async call => {
          const res = await call(`/api/brain-changes/${encodeURIComponent(id)}/accept`, { bot: agent, force: true })
          const b = await res.json().catch(() => null) as { path?: string; error?: string } | null
          return res.ok && b?.path ? { ok: true, path: b.path } : { ok: false, error: b?.error ?? `the dashboard answered ${res.status}` }
        })
        return r.ok ? r.value : r
      },
    })
    if (code) process.exitCode = code
  },
}

const learn: Command = {
  name: 'learn',
  startsDaemon: false,
  help: [
    '  seeyourai learn <rule> [--why "..."] | undo <c-id> | history [--since DATE]  [--agent NAME]   teach an agent one rule: it becomes a card the owner accepts in the dashboard (a bullet under ## Taught in CLAUDE.md); history lists every proposal and decision',
  ],
  run: async args => {
    const code = await runLearnCli(args, { home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
    if (code) process.exitCode = code
  },
}

const queue: Command = {
  name: 'queue',
  startsDaemon: false,
  help: [
    '  seeyourai queue work [--bot NAME] [--slots 2] [--window now|overnight|HH:MM-HH:MM] [--max-jobs 10] [--max-hours H] [--max-usd 10] [--stop-at-plan 90]   work the ready cards overnight, within a budget; one summary in the morning  [whole computer]',
    '  seeyourai queue status | stop   what the queue is doing / stop taking cards (running jobs finish)',
  ],
  run: async args => {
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
  },
}

const instance: Command = {
  name: 'instance',
  startsDaemon: false,
  help: [
    '  seeyourai instance start [AGENT] (--task "TEXT" | --task-file FILE) [--context-from web:THREAD [--context-messages N] [--context-minutes M]] [--tool claude|codex|grok|antigravity | --tier TIER] [--fork-session ID] [--on WORKER | --here]   start a copy of an agent you can talk to, in its own tmux session (own folder when AGENT is left out; its own tool unless told); --context-from gives it the last messages of that chat thread (default 20 messages within 30 minutes) as context/recent-chat.md, and with no task it picks up that conversation; --on runs it on a worker computer (Claude Code, a snapshot of the agent, the worker\'s own sign-in); left out, a worker with a free slot is picked, and the start output says where it went and why; --here (or --on this-computer) keeps it on this computer, with the folders of the seeyourai home a worker copy cannot read. An agent may start a copy of itself that way; steer it with `job say`',
    '  seeyourai instance list [--agent A] [--all] [--last] | show ID [--messages N] | end ID   the running copies (--last: each one\'s latest message) / a copy\'s thread / stop one',
  ],
  run: async args => {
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
          const p = await api('POST', '/api/jobs/placement', {}) as unknown as { ok: boolean; computer: string; local: boolean; skipped?: string[] }
          // This computer was picked because a worker cannot run jobs: say which, and why the clone is here.
          return p.ok ? { computer: p.computer, local: p.local, line: p.local && p.skipped?.length ? `${p.skipped.join('; ')}, so this clone runs here` : p.local ? '' : sentLine(p as never) } : null
        } catch { return null }
      },
      home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s), service: createInstanceService({ home: SEEYOURAI_HOME }),
      startRemoteAsOwner: async body => { const r = await viaDaemon('start an instance on a worker', '/api/instances', body, b => b.instance as Instance); return r.ok ? (r.value.ok ? { ok: true as const, instance: r.value.value } : r.value) : r },
      endRemoteAsOwner: async id => { const r = await viaDaemon('end an instance', `/api/instances/${encodeURIComponent(id)}/end`, { via: 'cli' }, () => true); return r.ok ? (r.value.ok ? { ok: true as const } : r.value) : r },
    })
    if (code) process.exitCode = code
  },
}

const tier: Command = {
  name: 'tier',
  startsDaemon: false,
  help: [
    '  seeyourai tier pick frontier|flagship|workhorse|small|local   the tool and model a job of that tier would run on now, and why (starts nothing)',
  ],
  run: async args => {
    const code = await runTierCli(args, { home: SEEYOURAI_HOME, port: DAEMON_PORT, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
    if (code) process.exitCode = code
  },
}

export const workerCommands: readonly Command[] = [worker, job, brain, learn, queue, instance, tier]
