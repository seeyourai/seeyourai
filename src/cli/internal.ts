// `seeyourai internal …`: what the harness runs itself, not people.

import { fileURLToPath } from 'node:url'
import { parseArgs } from '../lib/core/args.ts'
import { makeLogger } from '../lib/core/log.ts'
import { resolveBotContext } from '../lib/bot/config.ts'
import { cmdInject } from '../commands/inject.ts'
import { cmdReplyFallback } from '../commands/reply-fallback.ts'
import { cmdAgyHook } from '../commands/agy-hook.ts'
import { cmdCodexHook, cmdCodexNotify } from '../commands/codex-hook.ts'
import { cmdGrokHook } from '../commands/grok-hook.ts'
import { runWatchdogLoop } from '../commands/watchdog.ts'
import { switchDefaultBypassAt } from '../commands/bot-permissions.ts'
import { migrateHostInstructions, repairMaintainerLaunchFile } from '../commands/maintainer.ts'
import { notifyRestart } from '../commands/notify.ts'
import { cmdNotePicks } from '../commands/note-picks.ts'
import { BOTS_DIR, DAEMON_PORT, die, harnessVersion, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN } from './context.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import type { Command } from './command.ts'
import type { DaemonStart } from './context.ts'
import { hostStartsDaemon, runHost } from './maintainer-cli.ts'
import { runLimitsContext } from './plan.ts'
import { runJournalWorker } from './schedules.ts'
import { runWhenWorker } from '../commands/schedule-check.ts'
import { runDaemon } from './dashboard.ts'
import { assets, compiledBinary } from '../lib/core/assets.ts'
import { CHANNEL_SERVERS } from '../lib/channels/channel-setup.ts'
import { daemonUnit } from '../lib/system/daemon-unit.ts'
import { isAgentSession } from '../lib/bot/agent-session.ts'

/** `internal <command> --help`: asked about, so nothing runs. `internal host` has its own help. */
const asksHelp = (args: readonly string[]): boolean => args[0] !== 'host' && (args[1] === '--help' || args[1] === '-h')

const internal: Command = {
  name: 'internal',
  startsDaemon: args => asksHelp(args) ? false : args[0] === 'host' ? hostStartsDaemon(args.slice(1)) : !['app-guard', 'daemon', 'journal', 'note-picks', 'inject', 'ready-to-restart', 'reply-fallback', 'agy-hook', 'grok-hook', 'codex-hook', 'codex-notify', 'sdk-runner', 'channel', 'asset', 'daemon-unit', 'schedule-check', 'worker-maintenance', 'job-tools', 'job-call', 'clone-reply', 'job-sdk', 'job-browser-probe', 'exec-disclaimed', 'buzz-bridge', 'exposure'].includes(args[0] ?? ''),
  unattended: true,
  run: (args, daemon) => cmdInternal(args, daemon),
}

// What the harness runs itself: the dashboard service (daemon), the plan hook (limits-context),
// a channel's inject, a provider bot's Stop hook (reply-fallback), an Antigravity bot's hooks
// (agy-hook), the talk-journal worker (journal), a bot's watchdog loop (watchdog) and its
// restart message (notify-restart). A bot's channel servers (channel), and for install.sh a
// file of the harness's (asset) and whose the dashboard service is (daemon-unit).
async function cmdInternal(args: string[], daemon: DaemonStart): Promise<void> {
  const sub = args[0]
  // Before anything else: several of these act at once (a restart, a message to the owner), whatever flag comes after them.
  if (asksHelp(args)) {
    process.stdout.write(`internal ${sub}: a command seeyourai and its agents run, with no help of its own. It may act as soon as it is run. Nothing was done.\nCommands for people: seeyourai --help\n`)
    return
  }
  // The Host's own tools (not in the help): `internal host <verb>`.
  if (sub === 'host') return runHost(args.slice(1), daemon)
  if (sub === 'job-browser-probe') {
    const [, executable, tmpDir, marker, bind] = args
    if (!executable || !tmpDir || !marker) die('job browser probe: missing executable, temp folder or marker')
    const { probeJobBrowser } = await import('../lib/jobs/browser-preflight.ts')
    await probeJobBrowser(executable, tmpDir, marker, bind ?? '1')
    return
  }
  // What the bundled Buzz plugin starts: text between Buzz and the agents (commands/buzz-bridge.ts).
  // The exposure report, for the Host and other agents to read (not in the help): `internal exposure [--agent NAME] [--json] [--verbose]`.
  if (sub === 'exposure') {
    const { collectExposure, exposureText } = await import('../lib/system/exposure.ts')
    const { values, bools } = parseArgs(args.slice(1), { valueFlags: ['agent'], boolFlags: ['json', 'verbose'] })
    const report = await collectExposure({ home: SEEYOURAI_HOME, agent: values.agent, names: !!bools.verbose })
    process.stdout.write((bools.json ? JSON.stringify(report, null, 2) : exposureText(report)) + '\n')
    return
  }
  if (sub === 'buzz-bridge') {
    const { cmdBuzzBridge } = await import('../commands/buzz-bridge.ts')
    await cmdBuzzBridge(args.slice(1), SEEYOURAI_HOME)
    return
  }
  if (sub === 'worker-maintenance') {
    const { parseMaintenance, runWorkerMaintenance } = await import('../commands/worker-maintenance.ts')
    const task = parseMaintenance(args[1])
    if (!task) die('worker maintenance: missing command delivery')
    await runWorkerMaintenance({ home: SEEYOURAI_HOME, task, runner: SELF_RUN, harnessDir: SELF_HARNESS, binary: !!compiledBinary(), port: DAEMON_PORT })
    return
  }

  // A job's tool server, on stdio, as the job's Claude Code starts it (lib/jobs/job-command.ts).
  if (sub === 'job-tools') {
    const dir = args[1] === '--dir' ? args[2] : undefined
    if (!dir) die('usage: seeyourai internal job-tools --dir <folder>')
    const { runJobTools } = await import('../commands/job-tools-server.ts')
    await runJobTools(dir)
    return
  }

  // A local clone's Stop hook: the text of the turn that ended goes to its chat thread (lib/jobs/clone-reply.ts). Never fails the turn.
  if (sub === 'clone-reply') {
    const dir = args[1] === '--dir' ? args[2] : undefined
    if (!dir) return
    const { runCloneReply } = await import('../commands/job-tools-server.ts')
    await runCloneReply(dir, await new Response(Bun.stdin.stream()).text())
    return
  }

  // One tool call of an instance on a tool with no MCP tool server: JSON on stdin, the answer on stdout.
  if (sub === 'job-call') {
    const dir = args[1] === '--dir' ? args[2] : undefined
    if (!dir) die('usage: seeyourai internal job-call --dir <folder>  (the call as JSON on standard input)')
    const { runJobCall } = await import('../commands/job-tools-server.ts')
    const r = await runJobCall(dir, await new Response(Bun.stdin.stream()).text())
    process.stdout.write(`${r.out}\n`)
    if (r.code) process.exitCode = r.code
    return
  }

  // One job on the Claude Agent SDK, as the worker starts it (commands/job-sdk-run.ts): the prompt on stdin, stream-json lines out.
  if (sub === 'job-sdk') {
    const { runJobSdk } = await import('../commands/job-sdk-run.ts')
    const code = await runJobSdk(args.slice(1), {
      stdin: () => new Response(Bun.stdin.stream()).text(),
      write: l => { process.stdout.write(`${l}\n`) },
      err: l => { process.stderr.write(`${l}\n`) },
      env: process.env,
    })
    process.exitCode = code
    return
  }

  // A channel server, on stdio, as Claude Code starts it from a bot's .mcp.json
  // (channelServerSpec). The same code `bun channels/<name>/server.ts` runs: a module that
  // serves from the moment it is loaded. Literal imports, so a compiled binary carries them.
  if (sub === 'channel') {
    const name = args[1]
    if (name === 'mail') await import('../../channels/mail/server.ts')
    else if (name === 'web') await import('../../channels/web/server.ts')
    else if (name === 'scheduler') await import('../../channels/scheduler/server.ts')
    else if (name === 'telegram') await import('../../channels/telegram/server.ts')
    else if (name === 'probe') await import('../../channels/probe/server.ts')
    else if (name === 'buzz') await import('../../channels/buzz/server.ts')
    else die(`usage: seeyourai internal channel ${CHANNEL_SERVERS.join('|')}`)
    return
  }

  // A real path to one of the harness's own files, written out first in a binary (assets.ts).
  if (sub === 'asset') {
    const rel = args[1] ?? die('usage: seeyourai internal asset <path in the repository>')
    if (!assets().has(rel)) die(`no such file in this seeyourai: ${rel}`)
    process.stdout.write(assets().path(rel) + '\n')
    return
  }

  // The watchdog's launch when agents answer for themselves (lib/bot/own-responsibility.ts): becomes
  // the agent's program, macOS warnings then name it. Everything after the word is the command.
  if (sub === 'exec-disclaimed') {
    const { runExecDisclaimed } = await import('../commands/exec-disclaimed.ts')
    process.exit(await runExecDisclaimed(args.slice(1)))
  }

  // Why the dashboard service here is not this home's, or nothing (install.sh asks).
  if (sub === 'daemon-unit') {
    const u = daemonUnit()
    if (u.file !== null && u.whose !== 'ours') process.stdout.write(u.why + '\n')
    return
  }

  // Machine-level, not bot-scoped: handled before resolving a bot. The launchd/systemd unit runs this.
  if (sub === 'daemon') {
    const { values, bools } = parseArgs(args.slice(1), { valueFlags: ['port', 'bots-dir'], boolFlags: ['background'] })
    await runDaemon(values.port ? Number(values.port) : DAEMON_PORT, values['bots-dir'], { background: bools.background })
    return
  }

  // Machine-level (reports the operator's plan): answers before a bot context, so it works with BOT_ENV unset.
  if (sub === 'limits-context') {
    await runLimitsContext(args.slice(1))
    return
  }

  // A SessionStart hook: the agent's own schedules, and any that missed a run. Silent on any failure.
  if (sub === 'schedules-context') {
    const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] ?? '') : '' }
    const { glanceText } = await import('../lib/bot/schedule-glance.ts')
    const text = glanceText({ home: flag('--home'), agent: flag('--bot'), botDir: flag('--dir') })
    if (text) process.stdout.write(text + '\n')
    return
  }

  // A PreToolUse hook: blocks an agent's writes into applications (lib/bot/app-guard.ts). Never needs a bot context.
  // It answers within a few seconds whatever the disk does; a lookup left stuck is dropped by process.exit.
  if (sub === 'app-guard') {
    const { runAppGuard } = await import('../lib/bot/app-guard.ts')
    const i = args.indexOf('--log')
    const logFile = i >= 0 ? args[i + 1] : undefined
    const bi = args.indexOf('--bot')
    const bot = bi >= 0 ? (args[bi + 1] ?? '') : ''
    const stdin = await new Response(Bun.stdin.stream()).text().catch(() => '')
    // Tell the agent (once per day) what happened; the owner too only when GUARD_OWNER_NOTICES is on. Any failure here must never change the answer.
    const notice = async (send: (name: string, n: typeof import('../lib/bot/app-guard-notice.ts'), d: import('../lib/bot/app-guard-notice.ts').GuardNoticeDeps) => Promise<boolean>, subject: string) => {
      const n = await import('../lib/bot/app-guard-notice.ts')
      const { notify } = await import('../commands/notify.ts')
      const { messageBot, registerMailbox } = await import('../commands/mail.ts')
      const { botsDirOf } = await import('../lib/bot/bot-roster.ts')
      const nctx = await resolveBotContext({ selfHarnessDir: SELF_HARNESS, botEnvPath: process.env.BOT_ENV, botDirArg: process.env.BOT_ENV ? undefined : process.cwd(), botNameOverride: bot || process.env.BOT_NAME })
      const name = bot || nctx.botName
      await send(name, n, {
        stateDir: nctx.stateDir, now: Date.now,
        sendAgent: async m => { await registerMailbox(nctx.seeyouraiHome, 'seeyourai'); await messageBot(nctx.seeyouraiHome, botsDirOf(nctx.seeyouraiHome), name, m, { from: 'seeyourai', subject }); return true },
        sendOwner: m => notify(nctx, m),
        ownerNotices: n.guardOwnerNoticesOn(nctx.raw),
      })
    }
    const r = await runAppGuard(stdin, async m => { if (logFile) await makeLogger(logFile)(m) }, undefined, bot,
      target => notice((name, n, d) => n.noticeGuardBlock(name, target, d), 'Read guard blocked a command'),
      (path, target) => notice((name, n, d) => n.noticeSlowDisk(name, path, target, d), 'The disk did not answer'))
    if (r.stderr) process.stderr.write(r.stderr + '\n')
    process.exit(r.code)
  }

  // An agent says it is ready to be restarted onto new code: only writes the mark for the
  // calling agent; the tick restarts it when it is idle (an agent cannot restart itself).
  if (sub === 'ready-to-restart') {
    const { markReady } = await import('../lib/bot/restart-after-update.ts')
    const nctx = await resolveBotContext({ selfHarnessDir: SELF_HARNESS, botEnvPath: process.env.BOT_ENV, botDirArg: process.env.BOT_ENV ? undefined : process.cwd(), botNameOverride: process.env.BOT_NAME })
    process.stdout.write((await markReady(nctx.stateDir, Date.now()))
      ? `Marked ${nctx.botName} ready: it will be restarted onto the new code once it is idle.\n`
      : `Nothing to do: no restart is pending for ${nctx.botName}.\n`)
    return
  }

  // Run by a channel server inside its bot's own pane; names the tmux session.
  if (sub === 'inject') process.exit(await cmdInject(args[1]))

  // A provider bot's Stop hook: silent, and never a failure.
  if (sub === 'reply-fallback') {
    await cmdReplyFallback()
    process.exit(0)
  }

  // An Antigravity bot's lifecycle hook (PreInvocation, Stop): answers agy, never fails.
  if (sub === 'agy-hook') {
    await cmdAgyHook(args.slice(1))
    process.exit(0)
  }

  // A Grok Build bot's lifecycle hook (Stop and friends): answers grok, never fails.
  if (sub === 'grok-hook') {
    await cmdGrokHook(args.slice(1))
    process.exit(0)
  }

  // A Codex bot's lifecycle hook (Stop and friends) and `notify` command: never fail.
  if (sub === 'codex-hook') {
    await cmdCodexHook(args.slice(1))
    process.exit(0)
  }
  if (sub === 'codex-notify') {
    await cmdCodexNotify(args.slice(1))
    process.exit(0)
  }

  // The detached talk-journal worker the tick starts; names its bot explicitly.
  if (sub === 'journal') {
    await runJournalWorker(args[1] ?? die('usage: seeyourai internal journal <bot>'))
    return
  }

  // What the note picker wrote down for an agent (internal; not in the main help).
  if (sub === 'note-picks') {
    await cmdNotePicks(args.slice(1), SEEYOURAI_HOME, BOTS_DIR, die)
    return
  }

  // A schedule's `when:` check. The tick starts it and moves on; this process records the result.
  if (sub === 'schedule-check') {
    const bot = args[1] ?? die('usage: seeyourai internal schedule-check <bot> <run-id>')
    const runId = args[2] ?? die('usage: seeyourai internal schedule-check <bot> <run-id>')
    await runWhenWorker(SEEYOURAI_HOME, SELF_HARNESS, bot, runId)
    return
  }

  // Session-start hooks that announce or steer: only in the agent's own session, never in plain Claude Code in its folder.
  if ((sub === 'notify-restart' || sub === 'schedules-context') && !isAgentSession(process.env)) return

  const botEnvPath = process.env.BOT_ENV
  // Before its launch command is read: bypass by default becomes auto mode, once (bot-permissions.ts).
  const permSwitch = sub === 'watchdog' && botEnvPath ? await switchDefaultBypassAt(botEnvPath) : null
  // An existing Host pinned to default (or bypass / acceptEdits) is rewritten to auto before this launch.
  const maintainerMode = sub === 'watchdog' && botEnvPath ? repairMaintainerLaunchFile(botEnvPath) : null
  const resolveOpts = {
    selfHarnessDir: SELF_HARNESS,
    botEnvPath,
    botDirArg: botEnvPath ? undefined : process.cwd(),
    botNameOverride: process.env.BOT_NAME,
  }
  const ctx = await resolveBotContext(resolveOpts)
  switch (sub) {
    case 'watchdog': {
      const log = makeLogger(ctx.logFile, true)
      const d = permSwitch?.decision
      if (d?.action === 'switch') await log('permissions: switched from bypass (the old default) to auto mode; PERMISSIONS=auto recorded')
      if (d?.action === 'warn') await log(`permissions: kept on bypass, auto mode does not work on ${d.on}; the owner decides in Settings → Permissions`)
      if (maintainerMode) await log(`permissions: ${maintainerMode}`)
      const hostText = botEnvPath ? migrateHostInstructions(botEnvPath) : null
      if (hostText) await log(hostText)
      // The binary when compiled, else the checkout: what this watchdog's code is, until the bot restarts.
      const binary = isCompiledPath(fileURLToPath(import.meta.url))
      // Before each launch: a changed BOT_CMD applies without restarting this watchdog. No file, no refresh.
      const reload = botEnvPath
        ? async () => {
            if (!(await Bun.file(botEnvPath).exists())) throw new Error('the file is missing')
            // Each launch, not only the first: a command put back to default, bypass or acceptEdits is repaired again.
            const said = repairMaintainerLaunchFile(botEnvPath)
            if (said) await log(`permissions: ${said}`)
            const hostSaid = migrateHostInstructions(botEnvPath)
            if (hostSaid) await log(hostSaid)
            return resolveBotContext(resolveOpts)
          }
        : undefined
      await runWatchdogLoop(ctx, log, { version: harnessVersion(), kind: binary ? 'binary' : 'source', path: binary ? process.execPath : SELF_HARNESS, at: new Date().toISOString() }, reload)
      return
    }
    // A Claude Agent SDK agent's runner, started by its watchdog (sdk-watchdog.ts) in its pane.
    case 'sdk-runner': {
      const { runSdkRunner } = await import('../commands/sdk-runner.ts')
      const binary = isCompiledPath(fileURLToPath(import.meta.url))
      process.exit(await runSdkRunner(ctx, makeLogger(ctx.logFile, true), { binary: binary ? process.execPath : null }))
    }
    case 'notify-restart':
      await notifyRestart(ctx)
      return
    default:
      die(`internal: unknown subcommand '${sub}'`)
  }
}

export const internalCommands: Command[] = [internal]
