// `seeyourai spawn-session|spawn-worktree|update|uninstall|version`: this machine and this checkout.

import { homedir } from 'node:os'
import { parseArgs } from '../lib/core/args.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { runUpdate } from '../commands/update.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { releaseTag } from '../lib/core/binary-install.ts'
import { WORKER_CMD_ID_RE } from '../lib/jobs/worker-commands.ts'
import { runBinaryUpdate } from '../commands/update-binary.ts'
import { describeAppOffer, offerCheckoutApp, offerReleaseApp, runAppFetch } from '../commands/update-app.ts'
import { bunInstall, checkNewCode, updateVendored } from '../commands/update-apply.ts'
import { RUN_ID_RE, SHA_RE } from '../commands/update-state.ts'
import { launchedHow } from '../commands/update-job.ts'
import { daemonControl } from '../commands/update-daemon.ts'
import { MIGRATIONS } from '../migrations/index.ts'
import { waitingToMove } from '../migrations/003-agents-folder.ts'
import { hostWaitingToMove } from '../migrations/006-host-folder.ts'
import { describeResults, runMigrations } from '../lib/core/migrations.ts'
import { spawnSession } from '../commands/spawn-session.ts'
import { spawnWorktree } from '../commands/spawn-worktree.ts'
import { botServices, stopAndRetire } from '../commands/bot-lifecycle.ts'
import { backgroundDeps } from '../commands/daemon-background.ts'
import { declaredBotsHere, execRaw, realFs, uninstall } from '../commands/uninstall.ts'
import { daemonUnit } from '../lib/system/daemon-unit.ts'
import { userServicesUp } from '../lib/system/service-manager.ts'
import { join } from 'node:path'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { insideTick, scheduleCheck } from '../commands/update-schedules.ts'
import { BOTS_DIR, DAEMON_PORT, SELF_SCRIPT, SELF_SHELL, die, harnessVersion, lifecycle, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN } from './context.ts'
import { askOnce, atTerminal } from './prompt.ts'
import { ensureMaintainer, ensureSays, migrateMaintainerUsername, refreshMaintainerSettings, repairMaintainerLaunch } from '../commands/maintainer.ts'
import { capturePane } from '../lib/system/tmux.ts'
import { screenWorking } from '../lib/bot/working-cache.ts'
import { sessionOf } from '../lib/bot/bot-roster.ts'
import { bringUp } from '../commands/bot-lifecycle.ts'
import type { Command } from './command.ts'

const spawnSessionCmd: Command = {
  name: 'spawn-session',
  help: ['  seeyourai spawn-session <dir> [prompt]  [whole computer] detached remote-control session'],
  run: cmdSpawnSession,
}

async function cmdSpawnSession(args: string[]): Promise<void> {
  const dir = args[0] ?? die('usage: seeyourai spawn-session <dir> [prompt]')
  await spawnSession(dir, args[1], {}, m => process.stdout.write(m + '\n'))
}

const spawnWorktreeCmd: Command = {
  name: 'spawn-worktree',
  help: ['  seeyourai spawn-worktree <repo> <branch> [prompt]  [whole computer] worktree + session'],
  run: cmdSpawnWorktree,
}

async function cmdSpawnWorktree(args: string[]): Promise<void> {
  if (args.length < 2) die('usage: seeyourai spawn-worktree <repo> <branch> [prompt]')
  await spawnWorktree(args[0]!, args[1]!, args[2], { noSession: process.env.NO_SESSION === '1' }, m =>
    process.stdout.write(m + '\n'),
  )
}

const update: Command = {
  name: 'update',
  startsDaemon: false,
  help: [
    '  seeyourai update [--check] [--yes] [--force] [--version vYYYY.M.N | --latest | <ref>]',
    '  seeyourai update --app [--force]',
    '                                       [whole computer] update this install. The latest release is the default;',
    '                                       --version names one (v2026.12.1 or 2026.12.1; a beta such',
    '                                       as v2026.12.2-beta.1 only when named). Updates run immediately.',
    '                                       --yes is accepted for compatibility. Agents pick the',
    '                                       update up on its next restart (seeyourai agent restart <agent>).',
    '                                       --check reports the current and latest versions and whether',
    '                                       an update is available, changes nothing, and exits 0 on success.',
    '                                       A BINARY install (install.sh --binary): downloads that',
    '                                       release from GitHub, checks it against its SHA256SUMS and',
    '                                       that it runs, replaces this file in one step, and restarts',
    '                                       the dashboard service if it runs this file (put back if it',
    '                                       does not answer). An older --version is a downgrade, and',
    '                                       says so; --force reinstalls the same one. Release lookups start',
    '                                       anonymously and retry a refusal with GH_TOKEN, GITHUB_TOKEN',
    '                                       or a signed-in gh. SEEYOURAI_RELEASE_URL: a folder of one',
    "                                       release's files instead, as install.sh reads it.",
    '                                       It also fetches that release\'s Android app (checked against',
    '                                       the same SHA256SUMS) for the dashboard to offer the phone;',
    '                                       a release without one, or a failure there, changes nothing',
    '                                       else. --app: only that, for the release installed now',
    '                                       (--force: even over a newer build on offer).',
    '                                       A CHECKOUT: moves it to what its remote has (or <ref>,',
    '                                       or the release tag --version names). Refuses uncommitted or',
    '                                       unpushed work, checks the new code in a temporary checkout',
    '                                       first, then fast-forwards, restarts the dashboard service',
    '                                       (only if it runs this checkout) and rolls back if it does',
    '                                       not answer on the new commit. --check compares commits with',
    '                                       the remote without fetching. A <ref> or --latest older than what',
    '                                       is checked out is refused unless --force.',
    '                                       Exit 1 = not updated (nothing was changed), 2 = rolled back,',
    '                                       3 = rolled back but not fully (the output says whether the',
    '                                       old code was restored). The dashboard has',
    '                                       SEEYOURAI_UPDATE_HEALTH_SECONDS (default 30) to answer; a',
    '                                       slow start is rolled back, safely. Ctrl-C part way puts',
    '                                       back what has changed before it exits.',
  ],
  run: cmdUpdate,
}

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
  const { updateAgentHooks } = await import('../commands/restart-after-update.ts')
  const { runningBots, afterUpdate } = updateAgentHooks({ home: SEEYOURAI_HOME, botsDir: BOTS_DIR, harnessDir: SELF_HARNESS, hasSession })
  const runId = values['run-id']
  const managed = runId && WORKER_CMD_ID_RE.test(runId)
  const maintenance = managed ? await import('../commands/worker-maintenance.ts') : undefined
  const task = maintenance?.parseMaintenance(process.env.SEEYOURAI_WORKER_UPDATE) ?? null
  delete process.env.SEEYOURAI_WORKER_UPDATE
  if (managed && (!task || task.claim.id !== runId || task.claim.kind !== 'update' || !tag)) die('update: missing worker command delivery or release')
  const authorize = maintenance && runId ? () => maintenance.authorizeMaintenanceUpdate(SEEYOURAI_HOME, runId, task) : undefined
  // Read before anything changes: were schedules ticking, so that a tick can be waited for afterwards.
  const schedules = async () => {
    const { lastTickAt, tickIsRunning } = await import('../commands/ops-alert.ts')
    const { installedTickServes } = await import('../commands/background-watch.ts')
    const { registerTick } = await import('../commands/register-cron.ts')
    return scheduleCheck({
      wasRunning: tickIsRunning(SEEYOURAI_HOME),
      // An update run by a tick (SEEYOURAI_IN_TICK, set by `seeyourai tick`) does not wait for that tick, nor load its job.
      inTick: insideTick(process.env.SEEYOURAI_IN_TICK),
      lastTickAt: () => lastTickAt(SEEYOURAI_HOME),
      installed: () => installedTickServes(SEEYOURAI_HOME),
      reload: async () => registerTick(isCompiledPath(SELF_SCRIPT) ? SELF_SHELL : join(SELF_HARNESS, 'bin', 'seeyourai'), { reload: true }),
    })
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

const migrate: Command = {
  name: 'migrate',
  startsDaemon: false,
  help: [
    '  seeyourai migrate [--dry-run]       [whole computer] apply the numbered migrations this install has not had yet',
    '                                       (`seeyourai update` runs this after the new version is in',
    '                                       place). Each is recorded in ~/.seeyourai/brain.json once done;',
    '                                       one that fails stops the run and is tried again next time.',
    '                                       Never deletes your data. --dry-run: say what each would do.',
    "                                       Then makes this computer's Host if it should have one (docs/HOST.md).",
  ],
  run: async args => {
    const { positionals, bools } = parseArgs(args, { boolFlags: ['dry-run'] })
    if (positionals.length) die('usage: seeyourai migrate [--dry-run]')
    const dry = !!bools['dry-run']
    const { lines, code } = describeResults(await runMigrations(MIGRATIONS, { home: SEEYOURAI_HOME, version: harnessVersion() }, { dry }).catch(e => { die(e instanceof Error ? e.message : String(e)) }), dry)
    for (const l of [...lines, ...(dry ? [] : [...waitingToMove(SEEYOURAI_HOME), ...hostWaitingToMove(SEEYOURAI_HOME)])]) process.stdout.write(l + '\n')
    process.exitCode = code
    // This computer's Host, on the new code (`update` runs this command after the swap, whichever
    // version started the update): an install that has none gets it now (docs/HOST.md). Never fails.
    if (!dry && code === 0 && process.env.SEEYOURAI_TEST_SANDBOX !== '1') await maintainerAfterMigrate()
  },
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
    const r = await ensureMaintainer({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, bringUp: (n, service, o) => bringUp(n, service, lifecycle(undefined), o) })
    if (r.made || r.why === 'busy') process.stdout.write(`${ensureSays(r)}\n`)
  } catch (e) {
    process.stdout.write(`The Host was not made this time (${e instanceof Error ? e.message : String(e)}); the dashboard tries again on its own.\n`)
  }
}

const version: Command = {
  name: 'version',
  aliases: ['-v', '--version'],
  startsDaemon: false,
  help: ['  seeyourai version | --help           [whole computer]'],
  run: async () => void process.stdout.write(`seeyourai ${harnessVersion()}\n`),
}

const uninstallCmd: Command = {
  name: 'uninstall',
  // It must not start the dashboard it is about to remove.
  startsDaemon: false,
  help: [
    '  seeyourai uninstall [--dry-run] [--yes] [--purge]',
    '                                       [whole computer] remove what install put down: the tick (only its own crontab',
    '                                       lines), every agent stopped one at a time and its service put away,',
    '                                       the dashboard service or background process, the command and its',
    '                                       <agent> shortcuts, the PATH line, ~/.seeyourai/runtime. Lists all of',
    '                                       it first and asks (--yes: does not ask). Keeps agent folders and',
    '                                       ~/.seeyourai (settings, declarations, secrets); --purge removes',
    '                                       ~/.seeyourai too, but never an agent folder, checkouts/, provisioned/',
    '                                       or providers/. A failed step keeps the command, to run it again.',
    '                                       --dry-run: list it, change nothing. Exit 1 = something failed or',
    '                                       could not be checked',
  ],
  run: cmdUninstall,
}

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
        declared: () => declaredBotsHere(SEEYOURAI_HOME, { hasSession, services: async name => (await botServices(name, life)).map(s => s.file) }),
        stop: async name => (await stopAndRetire(name, life)).did,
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

export const machineCommands: Command[] = [spawnSessionCmd, spawnWorktreeCmd, update, migrate, uninstallCmd, version]
