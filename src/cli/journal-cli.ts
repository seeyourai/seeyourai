// `seeyourai journal`: gist notes of past conversations, and the detached worker that writes them.

import { join } from 'node:path'
import { parseArgs } from '../lib/core/args.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { makeLogger } from '../lib/core/log.ts'
import { resolveBotContext, type BotContext } from '../agents/index.ts'
import { declaredBotDir } from '../lib/core/declared.ts'
import { claudeOneshot, killOneshotsOnExit } from '../lib/claude/claude-oneshot.ts'
import { BOT_NAME_RE } from '../agents/view.ts'
import { journalCommand, journalTokenPath, journalWorker, type JournalRunDeps } from '../journal/app.ts'
import { ownerHere } from '../owner/index.ts'
import { BOTS_DIR, die, pathIsDir, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN } from './context.ts'
import type { Command } from './command.ts'

/** What `journal` does (its words and help: ./table/journal-cli.ts). */
export const journal: Command['run'] = cmdJournal

async function cmdJournal(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['since', 'confirm-calls'], boolFlags: ['dry-run', 'show', 'rebuild', 'consolidate'] })
  const name = positionals[0] ?? die('usage: seeyourai journal <agent> [--dry-run] [--since YYYY-MM-DD] [--show] [--consolidate [--dry-run]] [--rebuild --since YYYY-MM-DD (--dry-run | --confirm-calls N)]')
  const ctx = await journalContext(name)
  killOneshotsOnExit()
  const r = await journalCommand(ctx, makeLogger(ctx.logFile), journalDeps(ctx), { dryRun: bools['dry-run'], show: bools.show, since: values.since, rebuild: bools.rebuild, consolidate: bools.consolidate, confirmCalls: values['confirm-calls'] })
  process.stdout.write(r.text)
  if (!r.ok) process.exitCode = 1
}

// No clone and no harness pinning, unlike resolveBot(): this only reads a
// declaration that must already have a folder.
async function journalContext(name: string): Promise<BotContext> {
  if (!BOT_NAME_RE.test(name)) die(`'${name}' is not an agent name`)
  const botEnvPath = join(BOTS_DIR, `${name}.env`)
  if (!(await Bun.file(botEnvPath).exists())) die(`unknown agent '${name}' (no ${botEnvPath})`)
  const declared = parseEnvFile(await Bun.file(botEnvPath).text())
  const botDir = declaredBotDir(SEEYOURAI_HOME, name, declared)
  if (!(await pathIsDir(botDir))) die(`${name}: its folder does not exist yet: ${botDir}`)
  return resolveBotContext({ selfHarnessDir: SELF_HARNESS, botEnvPath, botNameOverride: name })
}

const journalDeps = (ctx: BotContext): JournalRunDeps => ({
  ask: claudeOneshot({ path: ctx.childEnv.PATH, tokenFile: journalTokenPath(SEEYOURAI_HOME) }),
  alert: m => ownerHere(SEEYOURAI_HOME, SELF_HARNESS).alert(m, { dedupKey: `journal_${ctx.botName}` }),
})

export async function runJournalWorker(name: string): Promise<void> {
  const ctx = await journalContext(name)
  const log = makeLogger(ctx.logFile)
  killOneshotsOnExit()
  // Each call has its own timeout; this is for everything else. Exiting drops the
  // machine lock, and an unfinished conversation is simply done again.
  setTimeout(() => {
    void log(`journal(${name}): worker still running after 8 min — exiting`).finally(() => process.exit(1))
  }, 8 * 60_000).unref()
  try {
    await journalWorker(ctx, log, journalDeps(ctx))
  } catch (err) {
    await log(`journal(${name}): worker FAILED: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

// Detached (own session and process group) so launchd, which kills a job's group when it
// restarts the daemon, leaves it alone. systemd needs KillMode=process, or the worker
// stops with its claude and the conversation is redone.
export function spawnJournalWorker(bot: string): void {
  Bun.spawn([...SELF_RUN, 'internal', 'journal', bot], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    detached: true,
  }).unref()
}
