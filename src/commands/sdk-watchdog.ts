// One launch of a Claude Agent SDK agent (BOT_HARNESS=claude-agent-sdk, lib/harness/sdk.ts). The
// watchdog loop is the same as for Claude Code (restart, capped backoff, crash alerts); only the
// launch differs: it numbers the launch (the generation the status must carry to be believed),
// then runs `seeyourai internal sdk-runner` as an argv child in the pane and waits for it. None of
// the Claude Code launch guards run, and BOT_CMD is never evaluated.

import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { compiledBinary, launcherOf } from '../lib/core/assets.ts'
import { exitLine } from '../lib/bot/last-exit.ts'
import { noteRunning } from '../lib/bot/provider.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { launchFastExitsPath } from './notify.ts'
import { SDK_GENERATION, SDK_GENERATION_ENV } from '../lib/harness/sdk.ts'
import { sdkSetup, writeSetupFailure, type SdkSetup } from './sdk-runner.ts'

export interface SdkOnceOpts {
  /** Start the runner (default a real child); returns its exit. */
  spawn?: (argv: string[], env: Record<string, string>, cwd: string) => { exited: Promise<number> }
  launcher?: string
  /** Check the setup (default the real one). */
  setup?: (ctx: BotContext) => Promise<SdkSetup>
}

/** Number this launch: one more than the last. */
export async function nextGeneration(stateDir: string): Promise<number> {
  const prev = Number((await readFile(join(stateDir, SDK_GENERATION), 'utf8').catch(() => '0')).trim()) || 0
  const next = prev + 1
  await writeFileAtomic(join(stateDir, SDK_GENERATION), `${next}\n`)
  return next
}

export async function readGeneration(stateDir: string): Promise<number | null> {
  const v = Number((await readFile(join(stateDir, SDK_GENERATION), 'utf8').catch(() => '')).trim())
  return Number.isFinite(v) && v > 0 ? v : null
}

/** The runner's argv: the launcher, never a shell string. */
export function sdkRunnerArgv(launcher: string): string[] {
  return [launcher, 'internal', 'sdk-runner']
}

export async function runSdkOnce(ctx: BotContext, log: Logger, fastExits = 0, o: SdkOnceOpts = {}): Promise<number> {
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})
  const generation = await nextGeneration(ctx.stateDir)
  // A start that cannot run is thrown to launchOrWait: told once per reason, tried again with the usual backoff.
  const setup = await (o.setup ?? (c => sdkSetup(c, { binary: compiledBinary() })))(ctx)
  if (setup.problem || !setup.key) {
    writeSetupFailure(ctx, generation, setup, Date.now())
    throw new Error(setup.problem ?? 'No Anthropic API key is set')
  }
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)
  await log(`launching (Claude Agent SDK, experimental): generation ${generation}  (cwd=${ctx.botDir})`)
  noteRunning(ctx)
  const argv = sdkRunnerArgv(o.launcher ?? launcherOf(ctx.harnessDir))
  const env = { ...ctx.childEnv, ...(ctx.botEnvPath ? { BOT_ENV: resolve(ctx.botEnvPath) } : {}), [SDK_GENERATION_ENV]: String(generation) }
  const child = o.spawn
    ? o.spawn(argv, env, ctx.botDir)
    : Bun.spawn(argv, { cwd: ctx.botDir, env, stdio: ['inherit', 'inherit', 'inherit'] })
  const code = await child.exited
  await log(exitLine(code, null))
  return code
}
