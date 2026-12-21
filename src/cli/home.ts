// Where this harness and its home are, how it runs itself, and how a command stops with a message.
// Light on purpose: src/cli.ts loads it for every command, before it knows which one (context.ts has the rest).

import { bunSafeFlags } from '../lib/core/dev-run.ts'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { isCompiledPath, resolveHarnessRoot } from '../lib/core/harness-root.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { setServerPrefixProvider } from '../lib/system/tmux.ts'
import { readOwnResponsibility, serverStartPrefix } from '../lib/bot/own-responsibility.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { assets } from '../lib/core/assets.ts'
import type { EnsureDaemonOutcome } from '../service/index.ts'
import { DEFAULT_PORT } from '../service/index.ts'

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

export const SELF_HARNESS = resolveHarnessRoot({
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
