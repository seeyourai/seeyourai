// `seeyourai dashboard|daemon|tls`: the dashboard, in this terminal or as a service.

import { parseArgs } from '../lib/core/args.ts'
import { hasSession, leaveTmux } from '../lib/system/tmux.ts'
import { daemonOwner, otherDaemon } from '../lib/access/daemon-proof.ts'
import { journalTickAll } from '../commands/journal-timer.ts'
import { tlsSetup, tlsStatus } from '../commands/tls.ts'
import { startDaemon } from '../commands/daemon.ts'
import { daemonRunning, daemonServiceAction, describePortHolder, foregroundAppApi, foregroundRefusal } from '../commands/daemon-service.ts'
import { daemonUnit } from '../lib/system/daemon-unit.ts'
import { DAEMON_PORT, die, harnessVersion, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import type { Command } from './command.ts'
import { spawnJournalWorker } from './schedules.ts'

const dashboard: Command = {
  name: 'dashboard',
  startsDaemon: false,
  help: [
    '  seeyourai dashboard [--port N] [--bots-dir DIR] run the daemon (dashboard + /api + /mcp) in this terminal',
    '                                       never starts the dashboard service; when that is installed and down on this',
    '                                       port, says how to start it. The app API (4302) only on the default port and',
    '                                       only when it is free, unless SEEYOURAI_APP_PORT asks for it',
  ],
  run: cmdDashboard,
}

async function cmdDashboard(args: string[]): Promise<void> {
  const { values } = parseArgs(args, { valueFlags: ['port', 'bots-dir'] })
  const port = values.port ? Number(values.port) : DAEMON_PORT
  // Never starts or kicks the service: this home's that answers is left to run (runDaemon says so).
  const answering = await daemonRunning(port)
  const why = foregroundRefusal(daemonUnit(), port, !!values.port, answering)
  if (why) throw new Error(why)
  if (answering) return runDaemon(port, values['bots-dir'])
  const app = await foregroundAppApi({ port, env: process.env })
  if (app.note) process.stderr.write(`seeyourai dashboard: ${app.note}\n`)
  await runDaemon(port, values['bots-dir'], app.appApiPort)
}

const daemon: Command = {
  name: 'daemon',
  startsDaemon: false,
  help: ['  seeyourai daemon [status|start|stop|restart]   control the always-on daemon service'],
  run: cmdDaemon,
}

async function cmdDaemon(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['port'] })
  const sub = positionals[0] ?? 'status'
  const port = values.port ? Number(values.port) : DAEMON_PORT
  if (sub === 'status') {
    const owner = await daemonOwner(port, SEEYOURAI_HOME)
    process.stdout.write(
      owner === 'other' ? `daemon: not running. ${otherDaemon(port)}\n`
      : owner !== 'none'
        ? `daemon: running at http://localhost:${port}  (dashboard + /api + /mcp)\n`
        : `daemon: not running on port ${port}  (start it: ./install.sh --with-daemon, or seeyourai internal daemon)\n`,
    )
    return
  }
  if (sub === 'start' || sub === 'stop' || sub === 'restart') {
    // An explicit `daemon start` may re-load an unloaded unit (e.g. after
    // `daemon stop`, which is a launchd bootout); the implicit self-heal never does.
    process.stdout.write((await daemonServiceAction(sub, { bootstrapIfUnloaded: sub === 'start' })) + '\n')
    // The daemon is read-only insight; bouncing it never touches running bots.
    if (sub !== 'stop') process.stdout.write('  (dashboard/API/MCP only — running bots are unaffected)\n')
    return
  }
  die(`daemon: unknown subcommand '${sub}' (status|start|stop|restart)`)
}

const tls: Command = {
  name: 'tls',
  help: ['  seeyourai tls [status|setup] [--force]   enable HTTPS on your tailnet name (needed for passkey login + installable app)'],
  run: cmdTls,
}

// HTTPS on the tailnet DNS name, needed for the installable app and passkeys
// (WebAuthn refuses a bare IP).
async function cmdTls(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['force'] })
  const sub = positionals[0] ?? 'status'
  const deps = { seeyouraiHome: SEEYOURAI_HOME }
  if (sub === 'status') {
    process.stdout.write(await tlsStatus(deps))
    return
  }
  if (sub === 'setup') {
    const r = await tlsSetup({ force: Boolean(bools.force) }, deps)
    process.stdout.write(r.text)
    if (!r.ok) process.exit(1)
    return
  }
  die(`tls: unknown subcommand '${sub}' (status|setup)`)
}

// Start the daemon if it is not running and block until interrupted.
export async function runDaemon(port: number, botsDir: string | undefined, appApiPort?: null): Promise<void> {
  if (await daemonRunning(port)) {
    process.stdout.write(`seeyourai daemon already running at http://localhost:${port}\n`)
    // Name the holder: under KeepAlive this repeats, and a stray daemon (different env)
    // has to be found and killed.
    try {
      const holder = await describePortHolder(port)
      if (holder) {
        process.stderr.write(
          `seeyourai daemon (pid ${process.pid}, ppid ${process.ppid}): port ${port} is held by [${holder}] — ` +
            `exiting. If that is not the supervised job, kill it by PID.\n`,
        )
      }
    } catch {
      /* diagnostics only */
    }
    return
  }
  // Started from a bot's pane, it is not in that bot.
  leaveTmux(process.env)
  let server
  try {
    server = await startDaemon({ port, botsDir, seeyouraiHome: SEEYOURAI_HOME, hasSession, version: harnessVersion(), harnessDir: SELF_HARNESS, appApiPort,
      journalCheck: () => journalTickAll({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, deps: { spawn: spawnJournalWorker } }),
    })
  } catch (err) {
    die(`daemon: could not bind port ${port} — ${err instanceof Error ? err.message : String(err)} (is another service using it?)`)
  }
  process.stdout.write(`seeyourai daemon → ${server.url}  ·  dashboard + /api + MCP at ${server.url}/mcp\n`)
  if (botsDir) process.stdout.write(`  showing declared bots + folder bots under ${botsDir}\n`)
  await new Promise<void>(resolve => {
    // Once: what is still finishing up is left to a second one.
    process.once('SIGINT', () => { server.stop(); resolve() })
  })
}

export const dashboardCommands: Command[] = [dashboard, daemon, tls]
