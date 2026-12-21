// What every CLI command shares: where this harness and its home are, how it runs itself,
// and the few helpers that turn a bot name into a bot (or stop with a message).

import { basename, dirname, join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { expandTilde } from '../lib/core/paths.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { hideCredentials } from '../lib/core/hide-credentials.ts'
import { checkoutQuiet, fetchTags } from '../lib/core/git.ts'
import { resolveBotContext, strayBotFiles, type BotContext, shortcutTarget, declaredBot, managedElsewhere, type DeclaredBot } from '../agents/index.ts'
import { declaredBotDir } from '../lib/core/declared.ts'
import { daemonRunning } from '../service/index.ts'
import { daemonStart } from '../commands/ask-daemon.ts'
import { BOTS_DIR, DAEMON_PORT, die, pathIsDir, SEEYOURAI_HOME, SELF_HARNESS, WATCHDOG_COMMAND, type DaemonStart } from './home.ts'

export { ALIAS_RUN, BOTS_DIR, DAEMON_PORT, die, harnessVersion, pathIsDir, SAY_IN, say, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN, SELF_SCRIPT, SELF_SHELL, WATCHDOG_COMMAND, type DaemonStart } from './home.ts'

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
