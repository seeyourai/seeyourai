// `seeyourai dashboard|daemon|tls`: the dashboard, in this terminal or as a service.

import { parseArgs } from '../lib/core/args.ts'
import { hasSession, leaveTmux } from '../lib/system/tmux.ts'
import { daemonOwner } from '../lib/access/daemon-proof.ts'
import { registryCheckin } from '../commands/registry-checkin.ts'
import { portalCheckinPass } from '../commands/portal.ts'
import { skillUsageCheck } from '../commands/skill-usage-check.ts'
import { memoryInboxCheck } from '../commands/memory-inbox-check.ts'
import { journalTickAll } from '../commands/journal-timer.ts'
import { tlsSetup, tlsStatus } from '../commands/tls.ts'
import { writeInstallPointer } from '../lib/core/install-pointer.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { startDaemon } from '../commands/daemon.ts'
import { switchAllDefaultBypass } from '../commands/bot-permissions.ts'
import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { alreadyAnswering, daemonAction, daemonHow, daemonRunning, daemonServiceAction, daemonServiceInstalled, describePortHolder, foregroundAppApi, foregroundRefusal, installDaemonService } from '../commands/daemon-service.ts'
import { backgroundDeps, claimBackground } from '../commands/daemon-background.ts'
import { daemonStatus, machineChecks } from '../commands/machine-check.ts'
import { daemonUnit, DEFAULT_PORT } from '../lib/system/daemon-unit.ts'
import { localTailnet } from '../lib/access/host-credential.ts'
import { userServicesUp } from '../lib/system/service-manager.ts'
import { DAEMON_PORT, die, harnessVersion, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN } from './context.ts'
import type { Command } from './command.ts'
import { spawnJournalWorker } from './schedules.ts'
import { threadReader } from '../lib/channels/thread-read.ts'
import { HistoryIndex } from '../lib/channels/history-index.ts'
import { workerPortFromEnv } from '../lib/jobs/worker-trust.ts'
import { workerBindHost } from '../lib/jobs/worker-invite.ts'
import { commandExists } from '../lib/system/proc.ts'
import { markThreadWriter } from '../lib/channels/thread-writers.ts'

const dashboard: Command = {
  name: 'dashboard',
  startsDaemon: false,
  help: [
    '  seeyourai dashboard [--port N] [--bots-dir DIR] [whole computer] run the daemon (dashboard + /api + /mcp) in this terminal',
    '                                       never starts the dashboard service; when that is installed and down on this',
    '                                       port, says how to start it. The app API (4302) only on the default port and',
    '                                       only when it is free, unless SEEYOURAI_APP_PORT asks for it',
  ],
  run: cmdDashboard,
}

async function cmdDashboard(args: string[]): Promise<void> {
  const { values } = parseArgs(args, { valueFlags: ['port', 'bots-dir'] })
  const port = values.port ? Number(values.port) : DAEMON_PORT
  // Never starts or kicks the service: this home's that answers is left to run.
  const answering = await daemonRunning(port)
  const unit = daemonUnit()
  const why = foregroundRefusal(unit, port, !!values.port, answering, unit.file === null || answering || (await userServicesUp()))
  if (why) throw new Error(why)
  if (answering) {
    const said = alreadyAnswering(port, await daemonOwner(port, SEEYOURAI_HOME))
    if (said.error) throw new Error(said.text)
    process.stdout.write(said.text + '\n')
    return
  }
  const app = await foregroundAppApi({ port, env: process.env })
  if (app.note) process.stderr.write(`seeyourai dashboard: ${app.note}\n`)
  await runDaemon(port, values['bots-dir'], { appApiPort: app.appApiPort })
}

const daemon: Command = {
  name: 'daemon',
  startsDaemon: false,
  help: [
    '  seeyourai daemon [status|start|stop|restart]   [whole computer] the always-on dashboard: as a service, or as a background',
    '                                       process where a service cannot be installed. Start installs a missing service.',
    '                                       status exits 3 when it is not running',
  ],
  run: cmdDaemon,
}

async function cmdDaemon(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['port'] })
  const sub = positionals[0] ?? 'status'
  const port = values.port ? Number(values.port) : DAEMON_PORT
  if (sub === 'status') {
    // The same check, and the same fix, as doctor's "Dashboard service".
    const owner = await daemonOwner(port, SEEYOURAI_HOME)
    const [check] = await machineChecks({ seeyouraiHome: SEEYOURAI_HOME, port, only: ['daemon'], owner: async () => owner })
    const { text, code } = daemonStatus(owner, check, port)
    process.stdout.write(text)
    process.exitCode = code
    return
  }
  if (sub === 'start' || sub === 'stop' || sub === 'restart') {
    if (sub === 'start') {
      const service = { seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, port }
      if (daemonUnit().whose === 'ours' && !(await daemonServiceInstalled(service)) && await userServicesUp()) {
        await installDaemonService(service)
      }
    }
    // An explicit `daemon start` may re-load an unloaded unit (e.g. after
    // `daemon stop`, which is a launchd bootout); the implicit self-heal never does.
    const said = await daemonAction(sub, {
      how: () => daemonHow(),
      service: action => daemonServiceAction(action, { bootstrapIfUnloaded: action === 'start' }),
      background: backgroundDeps(port, SEEYOURAI_HOME),
      home: SEEYOURAI_HOME, selfRun: SELF_RUN, port,
    })
    process.stdout.write(said + '\n')
    // The daemon is read-only insight; bouncing it never touches running bots.
    if (sub !== 'stop') process.stdout.write('  (dashboard/API/MCP only — running agents are unaffected)\n')
    return
  }
  die(`daemon: unknown subcommand '${sub}' (status|start|stop|restart)`)
}

const tls: Command = {
  name: 'tls',
  help: [
    '  seeyourai tls [status|setup] [--self-signed] [--force]   [whole computer] enable HTTPS',
    '                                       default uses Tailscale (verified cert, passkeys + installable app).',
    '                                       --self-signed: LAN fallback without Tailscale — encrypted on the network,',
    '                                       but the device cannot verify the server (warns once, no passkeys); Tailscale is better',
  ],
  run: cmdTls,
}

// HTTPS on the tailnet DNS name (or a self-signed LAN fallback when asked).
async function cmdTls(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['force', 'self-signed'] })
  const sub = positionals[0] ?? 'status'
  const deps = { seeyouraiHome: SEEYOURAI_HOME }
  if (sub === 'status') {
    process.stdout.write(await tlsStatus(deps))
    return
  }
  if (sub === 'setup') {
    const r = await tlsSetup({ force: Boolean(bools.force), selfSigned: Boolean(bools['self-signed']) }, deps)
    process.stdout.write(r.text)
    if (!r.ok) process.exit(1)
    return
  }
  die(`tls: unknown subcommand '${sub}' (status|setup)`)
}

// Start the daemon if it is not running and block until interrupted. `background`: it is this
// home's background dashboard (daemon-background.ts), which runs once: a second one exits.
export async function runDaemon(port: number, botsDir: string | undefined, o: { appApiPort?: null; background?: boolean } = {}): Promise<void> {
  if (o.background && !claimBackground(SEEYOURAI_HOME)) {
    process.stderr.write(`seeyourai daemon (pid ${process.pid}): this home's background dashboard is already starting or running; this one exits.\n`)
    return
  }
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
  // It writes thread files under the threads lock and reads archives: say so, or no thread rolls while it runs (lib/channels/thread-writers.ts).
  markThreadWriter(SEEYOURAI_HOME, 'dashboard', { version: harnessVersion() })
  // Chat threads start from the history index after a restart (a rebuildable copy; the files stay the truth).
  if (process.env.SEEYOURAI_NO_HISTORY_INDEX !== '1') threadReader.useIndex(new HistoryIndex(SEEYOURAI_HOME))
  let server
  try {
    server = await startDaemon({ port, botsDir, seeyouraiHome: SEEYOURAI_HOME, hasSession, version: harnessVersion(), harnessDir: SELF_HARNESS, appApiPort: o.appApiPort, workerPort: port === DEFAULT_PORT || process.env.SEEYOURAI_WORKER_PORT ? workerPortFromEnv() : null, workerPortWhen: 'needed', workerHost: workerBindHost({ env: process.env, tailnet: localTailnet, installed: () => commandExists('tailscale') }),
      // A new install starts Locked; one used before keeps working as it did (lib/access/access-profile).
      freshInstallProfile: 'locked',
      journalCheck: () => journalTickAll({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, deps: { spawn: spawnJournalWorker } }),
      registryCheck: () => registryCheckin({ seeyouraiHome: SEEYOURAI_HOME, botsDir, hasSession, version: harnessVersion(), port }),
      portalCheck: portalCheckinPass({ seeyouraiHome: SEEYOURAI_HOME, botsDir, version: harnessVersion(), port }),
      memoryInboxCheck: () => memoryInboxCheck({ home: SEEYOURAI_HOME, botsDir }),
      skillUsageCheck: () => skillUsageCheck({ home: SEEYOURAI_HOME, botsDir }),
    })
  } catch (err) {
    die(`daemon: could not bind port ${port} — ${err instanceof Error ? err.message : String(err)} (is another service using it?)`)
  }
  // Say where this install is, for programs that cannot be told (the Buzz plugin). A failure here must not stop the dashboard.
  await writeInstallPointer({ home: SEEYOURAI_HOME, binary: launcherOf(SELF_HARNESS), dashboard: server.url, version: harnessVersion(), startedAt: new Date().toISOString() }).catch(() => {})
  process.stdout.write(`seeyourai daemon → ${server.url}  ·  dashboard + /api + MCP at ${server.url}/mcp\n`)
  // Bypass by default becomes auto mode, once per bot; each running bot keeps what it has until its next restart.
  await reportDefaultSwitch(await switchAllDefaultBypass(botsDirOf(SEEYOURAI_HOME), { home: SEEYOURAI_HOME }).catch(e => ({ switched: [], warned: [], failed: [{ bot: '*', error: e instanceof Error ? e.message : String(e) }] })))
  if (botsDir) process.stdout.write(`  showing declared agents + folder agents under ${botsDir}\n`)
  await new Promise<void>(resolve => {
    // Once: what is still finishing up is left to a second one.
    process.once('SIGINT', () => { server.stop(); resolve() })
  })
}

function reportDefaultSwitch(r: Awaited<ReturnType<typeof switchAllDefaultBypass>>): void {
  for (const b of r.switched) process.stderr.write(`daemon: permissions: ${b} switched from bypass (the old default) to auto mode; applies at its next restart\n`)
  for (const w of r.warned) process.stderr.write(`daemon: permissions: ${w.bot} kept on bypass, auto mode does not work on ${w.on}\n`)
  for (const f of r.failed) process.stderr.write(`daemon: permissions: ${f.bot}: could not check (${f.error})\n`)
}

export const dashboardCommands: Command[] = [dashboard, daemon, tls]
