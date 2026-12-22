// `seeyourai spawn-session|spawn-worktree|update|uninstall|version`: this machine and this checkout.

import { agentControl } from '../session/control.ts'
import { homedir } from 'node:os'
import { parseArgs } from '../lib/core/args.ts'
import { hasSession, capturePane } from '../lib/system/tmux.ts'
import { bunInstall, checkNewCode, describeAppOffer, launchedHow, offerCheckoutApp, offerReleaseApp, RUN_ID_RE, runAppFetch, runBinaryUpdate, runUpdate, SHA_RE, updateVendored } from '../update/app.ts'
import { daemonControl } from '../update/index.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { releaseTag } from '../lib/core/binary-install.ts'
import { spawnSession, spawnWorktree, WORKER_CMD_ID_RE } from '../workers/app.ts'
import { MIGRATIONS } from '../migrations/index.ts'
import { waitingToMove } from '../migrations/003-agents-folder.ts'
import { hostWaitingToMove } from '../migrations/006-host-folder.ts'
import { describeResults, runMigrations } from '../lib/core/migrations.ts'
import { backgroundDeps, declaredBotsHere, execRaw, realFs, retireTickJob, uninstall } from '../service/app.ts'
import { daemonUnit, userServicesUp } from '../service/index.ts'
import { insideTick, scheduleCheck, type ScheduleCheck } from '../schedules/index.ts'
import { daemonMachine } from '../commands/ask-daemon.ts'
import { loginCheck } from '../commands/machine-check.ts'
import { BOTS_DIR, DAEMON_PORT, die, harnessVersion, lifecycle, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN } from './context.ts'
import { askOnce, atTerminal } from './prompt.ts'
import { ensureMaintainer, ensureSays, migrateMaintainerUsername, refreshMaintainerSettings, repairMaintainerLaunch } from '../host/app.ts'
import { screenWorking } from '../session/index.ts'
import { sessionOf } from '../agents/index.ts'
import type { Command } from './command.ts'

/** What `spawnSessionCmd` does (its words and help: ./table/machine.ts). */
export const spawnSessionCmd: Command['run'] = cmdSpawnSession

async function cmdSpawnSession(args: string[]): Promise<void> {
  const dir = args[0] ?? die('usage: seeyourai spawn-session <dir> [prompt]')
  await spawnSession(dir, args[1], {}, m => process.stdout.write(m + '\n'))
}

/** What `spawnWorktreeCmd` does (its words and help: ./table/machine.ts). */
export const spawnWorktreeCmd: Command['run'] = cmdSpawnWorktree

async function cmdSpawnWorktree(args: string[]): Promise<void> {
  if (args.length < 2) die('usage: seeyourai spawn-worktree <repo> <branch> [prompt]')
  await spawnWorktree(args[0]!, args[1]!, args[2], { noSession: process.env.NO_SESSION === '1' }, m =>
    process.stdout.write(m + '\n'),
  )
}

/** What `update` does (its words and help: ./table/machine.ts). */
export const update: Command['run'] = cmdUpdate

async function cmdUpdate(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { boolFlags: ['latest', 'check', 'yes', 'force', 'app'], valueFlags: ['run-id', 'expect', 'version'] })
  const usage = 'usage: seeyourai update [--check] [--yes] [--force] [--version vYYYY.M.N | --latest | <ref>]'
  const out = (line: string) => void process.stdout.write(line + '\n')
  // --app: the Android app of the release installed now, nothing else.
  if (bools.app) {
    if (positionals.length || bools.latest || bools.check || values.version !== undefined || values.expect !== undefined || values['run-id'] !== undefined) die('usage: seeyourai update --app [--force]')
    const binary = compiledBinary()
    if (!binary) {
      out('app: this is a checkout, which offers no release app: build the app and offer it yourself (apps/android/README.md, publish-local.sh).')
      process.exitCode = 1
      return
    }
    process.exitCode = await runAppFetch({ home: SEEYOURAI_HOME, binary, current: harnessVersion(), force: bools.force }, { out })
    return
  }
  const tag = values.version === undefined ? undefined : releaseTag(values.version) ?? die(`update: --version takes a release, like v2026.12.1 or 2026.12.1 (not '${values.version}'); nothing was changed`)
  if (positionals.length > 1 || [bools.latest, positionals.length > 0, tag !== undefined].filter(Boolean).length > 1) die(usage)
  if (values['run-id'] !== undefined && !RUN_ID_RE.test(values['run-id'])) die('update: bad --run-id')
  const { updateAgentHooks } = await import('../session/control.ts')
  const { runningBots, afterUpdate } = updateAgentHooks({ home: SEEYOURAI_HOME, botsDir: BOTS_DIR, harnessDir: SELF_HARNESS, hasSession })
  const runId = values['run-id']
  const managed = runId && WORKER_CMD_ID_RE.test(runId)
  const maintenance = managed ? await import('../workers/app.ts') : undefined
  const task = maintenance?.parseMaintenance(process.env.SEEYOURAI_WORKER_UPDATE) ?? null
  delete process.env.SEEYOURAI_WORKER_UPDATE
  if (managed && (!task || task.claim.id !== runId || task.claim.kind !== 'update' || !tag)) die('update: missing worker command delivery or release')
  const authorize = maintenance && runId ? () => maintenance.authorizeMaintenanceUpdate(SEEYOURAI_HOME, runId, task) : undefined
  // Read before anything changes: were schedules ticking, so that a tick can be waited for afterwards.
  const schedules = async () => {
    const { lastTickAt, tickIsRunning } = await import('../lib/core/clock-stamp.ts')
    const { installedTickServes } = await import('../service/index.ts')
    const check = scheduleCheck({
      wasRunning: tickIsRunning(SEEYOURAI_HOME),
      // An update run by a tick (SEEYOURAI_IN_TICK, set by `seeyourai tick`) does not wait for that tick, nor load its job.
      inTick: insideTick(process.env.SEEYOURAI_IN_TICK),
      lastTickAt: () => lastTickAt(SEEYOURAI_HOME),
      installed: () => installedTickServes(SEEYOURAI_HOME),
    })
    // Once a tick has come after the restart, the daemon runs schedules itself: take our old every-minute job away (only when that is safe).
    const wrapped: ScheduleCheck = { confirm: async (since, daemon, say) => {
      const r = await check.confirm(since, daemon, say)
      if (r && !r.warn) { const line = await retireTickJob({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, port: DAEMON_PORT }); if (line) say?.(line) }
      return r
    } }
    return wrapped
  }
  const ticks = await schedules()
  const dashboardRun = values['run-id'] !== undefined
  const frame = { home: SEEYOURAI_HOME, check: bools.check, runId: values['run-id'], from: dashboardRun ? 'dashboard' as const : 'cli' as const, how: dashboardRun ? launchedHow(process.env) : undefined }
  // A binary install: no checkout to fetch or fast-forward; the file is replaced by a release's.
  const binary = compiledBinary()
  if (binary) {
    if (positionals.length) die(`update: this is a binary install; name a release with --version (not '${positionals[0]}')`)
    if (values.expect !== undefined) die('update: --expect is for a checkout; a binary install takes --version')
    const code = await runBinaryUpdate(
      { ...frame, dir: binary, binary, current: harnessVersion(), tag, force: bools.force },
      {
        daemon: () => daemonControl({ port: DAEMON_PORT, home: SEEYOURAI_HOME, dir: SELF_HARNESS, binary }), schedules: () => ticks, runningBots, afterUpdate, out, authorize,
        app: async (rel, v, x) => describeAppOffer(await offerReleaseApp(rel, v, SEEYOURAI_HOME, x), v),
      },
    )
    process.exitCode = code === 0 && !bools.check ? await migrateAfterUpdate([binary], out) || code : code
    return
  }
  if (values.expect !== undefined && !SHA_RE.test(values.expect)) die('update: --expect takes a commit sha')
  const ref = bools.latest ? 'latest' : tag ?? positionals[0]
  const code = await runUpdate(
    { ...frame, dir: SELF_HARNESS, ref, force: bools.force, expect: values.expect, officialTag: managed ? tag : undefined },
    {
      authorize,
      install: dir => bunInstall(dir),
      check: dir => checkNewCode(dir),
      daemon: () => daemonControl({ port: DAEMON_PORT, home: SEEYOURAI_HOME, dir: SELF_HARNESS }),
      schedules: () => ticks,
      runningBots,
      afterUpdate,
      app: () => offerCheckoutApp(SELF_HARNESS, SEEYOURAI_HOME),
      vendored: (dir, r, superproject) => updateVendored(dir, r, superproject),
      out,
      log: out,
    },
  )
  process.exitCode = code === 0 && !bools.check ? await migrateAfterUpdate(SELF_RUN, out) || code : code
}

/** After an update, the NEW code runs the migrations: a fresh process of the swapped binary or checkout. */
async function migrateAfterUpdate(run: readonly string[], out: (l: string) => void): Promise<number> {
  const p = Bun.spawn([...run, 'migrate'], { stdout: 'inherit', stderr: 'inherit', env: process.env })
  const code = await p.exited
  if (code !== 0) {
    out('The update itself is done; the migrations did not finish. Run `seeyourai migrate` to see why and try again.')
    return code
  }
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') return code
  // A new Claude Code or harness may change whether channels work here: ask again (a few seconds, no model).
  // Its answer is only kept; nothing here fails the update.
  await Bun.spawn([...run, 'delivery', 'check'], { stdout: 'inherit', stderr: 'ignore', env: process.env, timeout: 90_000, killSignal: 'SIGKILL' }).exited.catch(() => {})
  return code
}

/** What `migrate` does (its words and help: ./table/machine.ts). */
export const migrate: Command['run'] = async args => {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['dry-run'] })
  if (positionals.length) die('usage: seeyourai migrate [--dry-run]')
  const dry = !!bools['dry-run']
  const { lines, code } = describeResults(await runMigrations(MIGRATIONS, { home: SEEYOURAI_HOME, version: harnessVersion() }, { dry }).catch(e => { die(e instanceof Error ? e.message : String(e)) }), dry)
  for (const l of [...lines, ...(dry ? [] : [...waitingToMove(SEEYOURAI_HOME), ...hostWaitingToMove(SEEYOURAI_HOME)])]) process.stdout.write(l + '\n')
  process.exitCode = code
  // This computer's Host, on the new code (`update` runs this command after the swap, whichever
  // version started the update): an install that has none gets it now (docs/HOST.md). Never fails.
  if (!dry && code === 0 && process.env.SEEYOURAI_TEST_SANDBOX !== '1') await maintainerAfterMigrate()
}

async function maintainerAfterMigrate(): Promise<void> {
  // An install made before the username `maintainer`: its Host takes it, once (docs/HOST.md).
  const said = await migrateMaintainerUsername({
    seeyouraiHome: SEEYOURAI_HOME,
    isBusy: async name => screenWorking(await capturePane(sessionOf(name, {})).catch(() => null)) === true,
  })
  if (said) process.stdout.write(`${said}\n`)
  const refreshed = refreshMaintainerSettings(SEEYOURAI_HOME)
  if (refreshed) process.stdout.write(`${refreshed}\n`)
  // An existing Host pinned to default (or bypass / acceptEdits) launches in auto from here on.
  const repaired = repairMaintainerLaunch(SEEYOURAI_HOME)
  if (repaired) process.stdout.write(`${repaired}\n`)
  try {
    const r = await ensureMaintainer({
      seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, bringUp: agentControl(lifecycle(undefined)).bringUp,
      newBotDeps: { signedIn: () => loginCheck({ seeyouraiHome: SEEYOURAI_HOME, askDaemon: () => daemonMachine(DAEMON_PORT, SEEYOURAI_HOME) }) },
    })
    if (r.made || r.why === 'busy') process.stdout.write(`${ensureSays(r)}\n`)
  } catch (e) {
    process.stdout.write(`The Host was not made this time (${e instanceof Error ? e.message : String(e)}); the dashboard tries again on its own.\n`)
  }
}

/** What `uninstallCmd` does (its words and help: ./table/machine.ts). */
export const uninstallCmd: Command['run'] = cmdUninstall

async function cmdUninstall(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['dry-run', 'yes', 'purge'] })
  if (positionals.length) die('usage: seeyourai uninstall [--dry-run] [--yes] [--purge]')
  const life = lifecycle(undefined)
  process.exitCode = await uninstall(
    { purge: !!bools.purge, dryRun: !!bools['dry-run'], yes: !!bools.yes },
    {
      platform: process.platform, home: homedir(), seeyouraiHome: SEEYOURAI_HOME, env: process.env, uid: process.getuid?.() ?? 0,
      exec: execRaw, fs: realFs,
      bots: {
        declared: () => declaredBotsHere(SEEYOURAI_HOME, { hasSession, services: async name => (await agentControl(life).services(name)).map(s => s.file) }),
        stop: async name => (await agentControl(life).retire(name)).did,
      },
      unit: () => daemonUnit(),
      servicesUp: () => userServicesUp(),
      background: backgroundDeps(DAEMON_PORT, SEEYOURAI_HOME),
      binary: compiledBinary(),
      pause: () => Bun.sleep(250),
    },
    {
      out: text => void process.stdout.write(text),
      confirm: atTerminal() ? async q => /^y(es)?$/i.test((await askOnce(q)).trim()) : null,
    },
  )
}
