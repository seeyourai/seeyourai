// Restart a bot's watchdog and agent session: launchd on macOS, systemd --user on Linux. Use
// it to load new engine code; the `seeyourai` skill's restart only relaunches the agent.
//
// The detached tmux session SURVIVES a service bounce, and the new watchdog would adopt the
// old pane and load nothing new. So the session is killed. Not from inside it.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { watchdogEnv, type BotContext, withBotLock, assertNotDisabled, isDisabled } from '../agents/index.ts'
import { assertProviderLaunchable } from '../harness/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { hasSession, killSession, newSession, currentSessionName } from '../lib/system/tmux.ts'
import { execCapture, sleep } from '../lib/core/proc.ts'
import { assertSure, serviceFiles, type ForHome, type ServiceFile, assertUnitKeepsTmux, serviceLoaded, type Exec } from '../service/index.ts'
import { assertSessionOurs } from '../lib/system/session-owner.ts'
import { forgetPlannedStart, notePlannedStart } from './planned-start.ts'


export interface RestartOpts {
  launchdLabel?: string
  /** Its plist, to load it again when it is not loaded (after a Stop). */
  launchdFile?: string
  systemdUnit?: string
  /** Files that launch the bot too, and are not loaded. */
  stale?: string[]
  /** The bot and its service as they are once nothing else is being done to it. */
  fresh?: () => Promise<{ ctx: BotContext; service: Service }>
  /** Runs the watchdog. Used to start the session when no OS service owns the bot. */
  watchdogCommand?: string[]
  platform?: NodeJS.Platform
  /** Set when seeyourai restarts it because something is wrong: the owner hears it is back, with these words. */
  trouble?: string
  /** launchctl / systemctl. Never the real one in a test. */
  exec?: Exec
  /** Max time to wait for the session to come back before warning. */
  waitMs?: number
}

type Service = Pick<RestartOpts, 'launchdLabel' | 'launchdFile' | 'systemdUnit' | 'stale'>

/** What restartService needs to know about the OS service that owns a bot, if any. It is
 *  found from the file that launches the bot: services may be named by hand, and a guessed
 *  name restarts a job that doesn't exist. Throws when it cannot be told which one does. */
export async function resolveService(botName: string, who?: ForHome & { serviceDir?: string; platform?: NodeJS.Platform; exec?: Exec; uid?: number }): Promise<Service> {
  const mac = (who?.platform ?? process.platform) === 'darwin'
  const dir = who?.serviceDir ?? join(homedir(), ...(mac ? ['Library', 'LaunchAgents'] : ['.config', 'systemd', 'user']))
  const found = await serviceFiles(botName, dir, mac ? '.plist' : '.service', who)
  assertSure(botName, found)
  let one = found[0]
  if (!one) return {}
  let stale: string[] = []
  if (found.length > 1) {
    const on: ServiceFile[] = []
    for (const f of found) if (await serviceLoaded({ manager: mac ? 'launchd' : 'systemd', id: f.id }, who)) on.push(f)
    if (on.length !== 1) throw new Error(`several services launch ${botName} (${found.map(f => f.path).join(', ')}). Keep one of them.`)
    one = on[0]!
    stale = found.filter(f => f !== one).map(f => f.path)
  }
  return { ...(mac ? { launchdLabel: one.id, launchdFile: one.path } : { systemdUnit: one.id }), ...(stale.length ? { stale } : {}) }
}

// A bot started by hand, or with its service unloaded, has nothing to bring it back: killing
// its session would only stop it, so the watchdog is started here.
async function startUnsupervised(ctx: BotContext, opts: RestartOpts, log: Logger): Promise<void> {
  if (!opts.watchdogCommand) {
    await log('start it again with: seeyourai agent run ' + ctx.botName)
    return
  }
  await log('starting its session again directly')
  // Killing the only session makes the tmux server exit, and a session asked for at
  // that moment can fail. Already running = a service got there first.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await sleep(500)
    if (await newSession(ctx.tmuxSession, { cwd: ctx.botDir, command: opts.watchdogCommand, env: watchdogEnv(ctx) })) return
    if (await hasSession(ctx.tmuxSession)) return
  }
  await log('  tmux could not start it')
}

// Run the service manager on the bot's service; without one, or when that fails (the
// job exists as a file but is unloaded), start the session directly.
async function startAgain(ctx: BotContext, service: string | undefined, cmd: string[], opts: RestartOpts, log: Logger, load?: string[]): Promise<void> {
  if (service) {
    await log(`restarting its service '${service}'…`)
    const exec = opts.exec ?? ((c: string[]) => execCapture(c))
    const r = await exec(cmd)
    if (r.code === 0) return
    if (load && (await exec(load)).code === 0) {
      await log('  it was not loaded (stopped); loaded it again')
      return
    }
    await log(`  ${cmd.slice(0, 2).join(' ')} failed (exit ${r.code})${r.stderr ? `: ${r.stderr}` : ''}. The service does not supervise this agent until it is loaded again.`)
  } else {
    // Never a guessed name. If a service we couldn't find relaunches the bot anyway,
    // it finds the session running and adopts it.
    await log('no OS service runs this agent')
  }
  await startUnsupervised(ctx, opts, log)
}

// Poll for the session: the service's relaunch takes 5-10 s.
async function waitForSession(session: string, timeoutMs: number, pollMs = 1000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await hasSession(session)) return true
    if (Date.now() >= deadline) return false
    await sleep(pollMs)
  }
}

// Throws on failure; the CLI decides the exit code.
export async function restartService(ctx: BotContext, opts: RestartOpts, log: Logger): Promise<void> {
  await assertRestartable(ctx, log)
  await withBotLock(ctx.seeyouraiHome, ctx.botName, 'restart', async () => {
    // It may have been removed or changed just before.
    if (ctx.botEnvPath && !existsSync(ctx.botEnvPath)) throw new Error(`no such agent: ${ctx.botName}`)
    const now = await opts.fresh?.()
    if (now) await assertRestartable(now.ctx, log)
    const live = now?.ctx ?? ctx
    // Asked for, so the owner is not told that it is back (back-online.ts). A restart that fails takes this back.
    await notePlannedStart(live.stateDir, opts.trouble ? { trouble: opts.trouble } : {})
    try {
      await bounce(live, now ? { ...opts, ...now.service } : opts, log)
    } catch (e) {
      await forgetPlannedStart(live.stateDir)
      throw e
    }
  })
}

async function assertRestartable(ctx: BotContext, log: Logger): Promise<void> {
  // Guard: refuse to run from inside the managed session.
  if (process.env.TMUX && (await currentSessionName()) === ctx.tmuxSession) {
    const msg = `refusing to run from inside the '${ctx.tmuxSession}' tmux session — open a separate terminal.`
    await log(msg)
    throw new Error(msg)
  }

  // A declaration its launch would refuse: say so while the bot is still up.
  try {
    assertNotDisabled(ctx.botName, ctx.raw)
    assertProviderLaunchable(ctx)
  } catch (e) {
    const msg = `not restarting: ${e instanceof Error ? e.message : String(e)}`
    await log(msg)
    throw new Error(msg)
  }
}

async function bounce(ctx: BotContext, opts: RestartOpts, log: Logger): Promise<void> {
  // Whatever says no says it while the bot is still up.
  const platform = opts.platform ?? process.platform
  if (platform === 'linux' && opts.systemdUnit) await assertUnitKeepsTmux(opts.systemdUnit, { exec: opts.exec })
  if (await hasSession(ctx.tmuxSession)) await assertSessionOurs(ctx.tmuxSession, ctx.botName, { seeyouraiHome: ctx.seeyouraiHome, platform })
  if (opts.stale?.length) await log(`not loaded, so left alone: ${opts.stale.join(', ')}. Delete what is not needed.`)

  await log(`killing tmux session '${ctx.tmuxSession}' (if running)…`)
  const killed = await killSession(ctx.tmuxSession)
  await log(killed ? '  session killed' : '  no session running')

  if (platform === 'darwin') {
    const label = opts.launchdLabel
    await startAgain(ctx, label, ['launchctl', 'kickstart', '-k', `gui/${process.getuid!()}/${label}`], opts, log,
      opts.launchdFile ? ['launchctl', 'bootstrap', `gui/${process.getuid!()}`, opts.launchdFile] : undefined)
  } else if (platform === 'linux') {
    const unit = opts.systemdUnit
    await startAgain(ctx, unit, ['systemctl', '--user', 'restart', unit ?? ''], opts, log)
  } else {
    const msg = `unsupported OS: ${platform} — restart the service manually.`
    await log(msg)
    throw new Error(msg)
  }

  // Report the TRUTH: poll until the session is actually back (or genuinely give up).
  const waitMs = opts.waitMs ?? 30_000
  if (await waitForSession(ctx.tmuxSession, waitMs)) {
    await log(`session '${ctx.tmuxSession}' is back up. attach with: tmux attach -t ${ctx.tmuxSession}`)
  } else {
    // Thrown, not just logged: the caller's exit code and fleet report come from this.
    const msg =
      `session '${ctx.tmuxSession}' did not come back within ${Math.round(waitMs / 1000)}s. ` +
      `Check ${ctx.logFile} and the service logs.`
    await log(`FAILED: ${msg}`)
    throw new Error(msg)
  }
}

// Fleet restart. A BOT has its own service and a tmux session that must be killed. The DAEMON
// has no session and touches no bot, so it is safe to bounce at any time.

/** For RestartOpts.fresh: the bot's declaration and service, read again. */
export const freshly = (ctx: BotContext, context?: (bot: string) => Promise<BotContext>) => async () => ({
  ctx: context ? await context(ctx.botName) : ctx,
  service: await resolveService(ctx.botName, { seeyouraiHome: ctx.seeyouraiHome }),
})

export interface FleetRestartResult {
  name: string
  status: 'restarted' | 'skipped-self' | 'skipped-disabled' | 'failed'
  detail?: string
}

/**
 * Restart every declared bot, one at a time: simultaneous starts race for the shared plugin
 * cache, and the loser's channel never spawns.
 *
 * The bot this runs inside is SKIPPED (`skipped-self`): it would kill itself mid-command.
 */
export async function restartFleet(
  bots: BotContext[],
  log: Logger,
  opts: { waitMs?: number; watchdogCommand?: string[]; context?: (bot: string) => Promise<BotContext> } = {},
): Promise<FleetRestartResult[]> {
  const inSession = process.env.TMUX ? await currentSessionName() : null
  const results: FleetRestartResult[] = []

  for (const ctx of bots) {
    if (inSession && inSession === ctx.tmuxSession) {
      await log(
        `SKIPPING '${ctx.botName}' — this command is running inside its own tmux session and would kill itself. ` +
          `Restart it separately from a plain terminal: seeyourai agent restart ${ctx.botName}`,
      )
      results.push({ name: ctx.botName, status: 'skipped-self' })
      continue
    }
    if (isDisabled(ctx.raw)) {
      await log(`SKIPPING '${ctx.botName}': it is disabled (seeyourai agent enable ${ctx.botName})`)
      results.push({ name: ctx.botName, status: 'skipped-disabled' })
      continue
    }
    try {
      await restartService(ctx, { ...opts, fresh: freshly(ctx, opts.context) }, log)
      results.push({ name: ctx.botName, status: 'restarted' })
    } catch (e) {
      // One bot failing must not abandon the rest of the fleet.
      const detail = e instanceof Error ? e.message : String(e)
      await log(`FAILED to restart '${ctx.botName}': ${detail}`)
      results.push({ name: ctx.botName, status: 'failed', detail })
    }
  }
  return results
}

export function formatFleetResults(results: FleetRestartResult[], daemon?: string): string {
  const icon = { restarted: '✅', 'skipped-self': '⏭ ', 'skipped-disabled': '⏭ ', failed: '❌' } as const
  const lines = results.map(r => `${icon[r.status]} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`)
  if (daemon) lines.push(daemon)
  const skipped = results.filter(r => r.status === 'skipped-self')
  if (skipped.length) {
    lines.push('', `NOT restarted (would have killed the running command): ${skipped.map(s => s.name).join(', ')}`)
  }
  const failed = results.filter(r => r.status === 'failed')
  if (failed.length) lines.push('', `FAILED: ${failed.map(f => f.name).join(', ')}`)
  return lines.join('\n')
}
