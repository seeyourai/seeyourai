// What every CLI command shares: where this harness and its home are, how it runs itself,
// and the few helpers that turn a bot name into a bot (or stop with a message).

import { bunSafeFlags } from '../lib/core/dev-run.ts'
import { basename, dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { isCompiledPath, resolveHarnessRoot } from '../lib/core/harness-root.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { hideCredentials } from '../lib/access/hide-credentials.ts'
import { setServerPrefixProvider } from '../lib/system/tmux.ts'
import { readOwnResponsibility, serverStartPrefix } from '../lib/bot/own-responsibility.ts'
import { checkoutQuiet, fetchTags } from '../lib/system/git.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { assets } from '../lib/core/assets.ts'
import { declaredBotDir, resolveBotContext, strayBotFiles, type BotContext } from '../lib/bot/config.ts'
import { daemonRunning, type EnsureDaemonOutcome } from '../commands/daemon-service.ts'
import { daemonStart } from '../commands/ask-daemon.ts'
import { shortcutTarget } from '../commands/bot-shortcut.ts'
import { declaredBot, managedElsewhere, type DeclaredBot } from '../commands/bot-lifecycle.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'

// src/cli.ts, the entry point. A compiled binary bundles every module into one virtual path.
const HERE = fileURLToPath(import.meta.url)
export const SELF_SCRIPT = isCompiledPath(HERE) ? HERE : fileURLToPath(new URL('../cli.ts', import.meta.url))
/** argv prefix that re-invokes this CLI (a compiled binary is the CLI; under bun it is [bun, cli.ts]). */
export const SELF_RUN = isCompiledPath(SELF_SCRIPT) ? [process.execPath] : [process.execPath, ...bunSafeFlags(dirname(dirname(SELF_SCRIPT))), SELF_SCRIPT]
/** What a `<bot>` shortcut calls: the launcher, since bun's own path can name a version an upgrade deletes. */
const LAUNCHER = join(dirname(SELF_SCRIPT), '..', 'bin', 'seeyourai')
export const ALIAS_RUN = !isCompiledPath(SELF_SCRIPT) && existsSync(LAUNCHER) ? [LAUNCHER] : SELF_RUN
/** single shell command that runs this CLI (for the crontab line). */
export const SELF_SHELL = SELF_RUN.join(' ')

export const SEEYOURAI_HOME = expandTilde(process.env.SEEYOURAI_HOME || defaultHarnessHome())
// A tmux server started by seeyourai answers for itself in macOS warnings (own-responsibility.ts); read at each start.
setServerPrefixProvider(() => process.env.SEEYOURAI_TEST_SANDBOX === '1' ? [] : serverStartPrefix({ computerOn: readOwnResponsibility(SEEYOURAI_HOME), selfRun: SELF_RUN }))
export const BOTS_DIR = botsDirOf(SEEYOURAI_HOME)

export const SELF_HARNESS = await resolveHarnessRoot({
  scriptPath: SELF_SCRIPT, execPath: process.execPath, runtime: assets().build() ? () => assets().root() : undefined,
})

// Default daemon port; not 8787 (commonly taken). Override with --port or SEEYOURAI_PORT.
export const DAEMON_PORT = Number(process.env.SEEYOURAI_PORT) || DEFAULT_PORT

export const WATCHDOG_COMMAND = [...SELF_RUN, 'internal', 'watchdog']

/** The thread Talk shows. */
export const SAY_IN = 'voice'

/** What starting the dashboard service did before the command ran; undefined = it was not tried. */
export type DaemonStart = EnsureDaemonOutcome | undefined

export function die(msg: string): never {
  process.stderr.write(`seeyourai: ${msg}\n`)
  process.exit(1)
}

export const say = (lines: string[]) => { for (const l of lines) process.stdout.write(l + '\n') }

/** The release tag this checkout is on, or `<last tag>-dev+<sha>` (release-version.ts); a binary's, from when it was built. */
export const harnessVersion = (): string => assets().build()?.version ?? repoVersion(SELF_HARNESS).version

export async function pathIsDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}

// Declared SEEYOURAI_DIR wins; pinned to SEEYOURAI_VERSION when both are set.
async function selectHarness(declared: Record<string, string>): Promise<string> {
  const harnessDir = declared.SEEYOURAI_DIR ? expandTilde(declared.SEEYOURAI_DIR) : SELF_HARNESS
  if (declared.SEEYOURAI_DIR && declared.SEEYOURAI_VERSION) {
    await fetchTags(harnessDir).catch(() => {})
    if (!(await checkoutQuiet(harnessDir, declared.SEEYOURAI_VERSION))) {
      process.stderr.write(`warn: couldn't checkout ${declared.SEEYOURAI_VERSION} in ${harnessDir}\n`)
    }
  }
  return harnessDir
}

// A name containing "/" is a path to a bot dir. The missing-dir check must run before
// resolveBotContext, which mkdirs the state dir and would defeat the first-run clone.
export async function resolveBot(name: string): Promise<BotContext> {
  if (name.includes('/')) {
    return resolveBotContext({ selfHarnessDir: SELF_HARNESS, botDirArg: name, botNameOverride: basename(name) })
  }
  const botEnvPath = join(BOTS_DIR, `${name}.env`)
  if (!(await Bun.file(botEnvPath).exists())) {
    throw new Error(`unknown agent '${name}' (no ${botEnvPath}). Add it: seeyourai agent add ${name} --repo <url>`)
  }
  const declared = parseEnvFile(await Bun.file(botEnvPath).text())
  const botDir = declaredBotDir(SEEYOURAI_HOME, name, declared)

  if (!(await pathIsDir(botDir))) {
    if (declared.BOT_REPO) {
      process.stdout.write(`cloning ${hideCredentials(declared.BOT_REPO)} -> ${botDir}\n`)
      await mkdir(dirname(botDir), { recursive: true })
      const r = await Bun.spawn(['git', 'clone', '--', declared.BOT_REPO, botDir], {
        stdout: 'inherit',
        stderr: 'inherit',
      }).exited
      if (r !== 0) throw new Error('clone failed')
    } else {
      throw new Error(`agent dir missing and no BOT_REPO to clone: ${botDir}`)
    }
  }

  const harnessDir = await selectHarness(declared)
  return resolveBotContext({ selfHarnessDir: harnessDir, botEnvPath, botDirArg: botDir, botNameOverride: name })
}

/** Note files a bot left in the harness folder when it ran without BOT_DIR. */
export async function noteStrayBotFiles(ctx: BotContext): Promise<void> {
  if (!ctx.botEnvPath || ctx.raw.BOT_DIR) return
  const { dir, files } = await strayBotFiles(ctx.harnessDir)
  if (!files.length || dir === ctx.botDir) return
  process.stdout.write(
    `note: ${ctx.botName} runs in ${ctx.botDir}. An older version ran agents without BOT_DIR in ${dir}, ` +
      `where there are memory or schedule files (${files.slice(0, 3).join(', ')}${files.length > 3 ? `, and ${files.length - 3} more` : ''}). ` +
      `Nothing was moved: copy over what is ${ctx.botName}'s.\n`,
  )
}

/** A declared bot that this machine runs, or stop and say why not. */
export async function managedHere(name: string): Promise<DeclaredBot> {
  const bot = (await declaredBot(SEEYOURAI_HOME, name)) ?? die(`no such agent: ${name} (seeyourai agent list)`)
  const why = managedElsewhere(bot)
  if (why) die(why)
  return bot
}

/** Where a bot's `<name>` shortcut goes. */
export const defaultBindir = (): string => shortcutTarget(SEEYOURAI_HOME, SELF_HARNESS).bindir

/** What starting, stopping and removing a bot need. `daemon`: what this command did about the dashboard. */
export const lifecycle = (daemon: DaemonStart) => ({
  seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, watchdogCommand: WATCHDOG_COMMAND,
  askDaemon: async (bot: string) => {
    // One this command spawned is in this SSH session too, so it is no better.
    if (daemon === 'spawned-detached') return null
    // Its service was asked to start only just now.
    for (let i = 0; daemon === 'started' && i < 40 && !(await daemonRunning(DAEMON_PORT)); i++) await Bun.sleep(500)
    return daemonStart(DAEMON_PORT, SEEYOURAI_HOME, bot)
  },
})
