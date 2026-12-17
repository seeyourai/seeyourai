// One launch of a Pi bot (BOT_HARNESS=pi, lib/harness/pi.ts). The watchdog loop is the same as for
// the other tools (restart, backoff, crash alerts); only the launch differs. The bot's own Pi config
// folder gets its models.json (a local Ollama model, when declared), its folder gets
// AGENTS.override.md with the instructions and the managed rules, and Pi starts with the start line
// as its first prompt. No wake loop: nothing here can tell when Pi is idle (docs/AGENT-TOOLS.md#pi).

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchCommand, readOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../cli/context.ts'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { provisionAssembledInstructions } from '../lib/harness/assemble-instructions.ts'
import { harnessRulesBlocks } from '../lib/bot/managed-rules.ts'
import { provisionTelegramEnv } from './bot-folder.ts'
import { capturePane, hasSession, tmuxAvailable } from '../lib/system/tmux.ts'
import { shellQuote } from '../lib/system/tmux-attach.ts'
import { exitLine, lastWords } from '../lib/bot/last-exit.ts'
import { noteRunning } from '../lib/bot/provider.ts'
import { launchFastExitsPath } from './notify.ts'
import { START_LINE } from '../lib/harness/antigravity.ts'
import { PI_AGENT_DIR, PI_MODELS_FILE, piAvailable, piLaunchCmd, piLocalModelOf, renderPiModels } from '../lib/harness/pi.ts'

export interface PiOnceOpts {
  /** Spawn the launch (default the real thing); the command is what would run. */
  spawn?: (cmd: string) => { exited: Promise<number> }
  disclaim?: Partial<Parameters<typeof launchCommand>[1]>
  screen?: () => Promise<string | null>
}

/** Write Pi's private config (models.json) and the instructions; returns what changed. Throws on a bad local-model declaration. */
export async function providePiFolder(ctx: BotContext, log: Logger): Promise<string[]> {
  const { local, error } = piLocalModelOf(ctx.raw)
  if (error) throw new Error(`${ctx.botName}: not launching: ${error}`)
  const changed: string[] = []
  const models = renderPiModels(local)
  if (models !== null) {
    const dir = join(ctx.stateDir, PI_AGENT_DIR)
    const path = join(dir, PI_MODELS_FILE)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if ((await readFile(path, 'utf8').catch(() => null)) !== models) {
      await writeFileAtomic(path, models, { mode: 0o600 })
      changed.push(path)
      await log(`pi: wrote ${PI_MODELS_FILE} for ${local!.model} at ${local!.url}`)
    }
  }
  await provisionTelegramEnv(ctx)
  const wrote = await provisionAssembledInstructions(ctx.botDir, 'agents-override', line => log(`pi: ${line}`), await harnessRulesBlocks(ctx, log))
  if (wrote) changed.push(wrote)
  return changed
}

export async function runPiOnce(ctx: BotContext, log: Logger, fastExits = 0, o: PiOnceOpts = {}): Promise<number> {
  const there = piAvailable(ctx.botCmd, bin => Bun.which(bin, { PATH: ctx.childEnv.PATH }))
  if (!there.ok && !o.spawn) throw new Error(`${ctx.botName}: not launching: ${there.reason}`)
  await providePiFolder(ctx, log)
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)
  const { local } = piLocalModelOf(ctx.raw)
  await log(`launching (Pi, experimental): ${piLaunchCmd(ctx.botCmd, local)}  (cwd=${ctx.botDir})`)
  noteRunning(ctx)
  const launch = launchCommand(piLaunchCmd(ctx.botCmd, local), { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), ...o.disclaim, selfRun: o.disclaim?.selfRun ?? SELF_RUN })
  if (launch.note) await log(launch.note)
  // A positional message is Pi's first prompt: the same start line the other tools get.
  const cmd = `${launch.cmd} ${shellQuote(START_LINE)}`
  const child = o.spawn ? o.spawn(cmd) : Bun.spawn(['sh', '-c', cmd], { cwd: ctx.botDir, env: ctx.childEnv, stdio: ['inherit', 'inherit', 'inherit'] })
  const exitCode = await child.exited
  const screen = o.screen ?? (async () => (tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? capturePane(ctx.tmuxSession) : null))
  await log(exitLine(exitCode, lastWords(await screen().catch(() => null))))
  return exitCode
}
