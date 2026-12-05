// The talk journal's per-minute check, run by the DAEMON and not by the cron tick:
// on macOS a cron job cannot read the login keychain, so a `claude` started from
// cron is not signed in. A launchd job in the user's session is, and so is what it
// starts.

import { readFile, stat } from 'node:fs/promises'
import { type BotContext, declaredBotDir, resolveBotContext } from '../lib/bot/config.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botsDirOf, declaredFiles } from '../lib/bot/bot-roster.ts'
import { parseJournalConfig } from '../lib/talk/talk-journal.ts'
import { journalTick, type JournalTickDeps } from './talk-journal.ts'
import { makeLogger, type Logger } from '../lib/core/log.ts'

export interface JournalTickAllOpts {
  seeyouraiHome: string
  harnessDir: string
  deps: JournalTickDeps
  /** Per bot; default its own log file. */
  logFor?: (ctx: BotContext) => Logger
  report?: (line: string) => void
}

const toStderr = (line: string): void => void process.stderr.write(`${line}\n`)

/** One pass over the declared bots. One bot's trouble never stops the others. */
export async function journalTickAll(o: JournalTickAllOpts): Promise<void> {
  for (const { name, envPath: botEnvPath } of (await declaredFiles(botsDirOf(o.seeyouraiHome), { sort: true })) ?? []) {
    try {
      // The declaration decides, before anything else: resolving a bot creates its folders.
      const declared = parseEnvFile(await readFile(botEnvPath, 'utf8'))
      if (!parseJournalConfig(declared).enabled) continue
      if (!(await stat(declaredBotDir(o.seeyouraiHome, name, declared)).then(s => s.isDirectory(), () => false))) continue // not cloned yet
      const ctx = await resolveBotContext({
        selfHarnessDir: o.harnessDir, botEnvPath, botNameOverride: name, env: { ...process.env, SEEYOURAI_HOME: o.seeyouraiHome },
      })
      await journalTick(ctx, (o.logFor ?? (c => makeLogger(c.logFile)))(ctx), o.deps)
    } catch (err) {
      (o.report ?? toStderr)(`daemon: talk journal check for ${name} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

/** What startPeriodic keeps time by; a test passes a fake one. */
export interface IntervalClock {
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(timer: unknown): void
}
const realClock: IntervalClock = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: t => clearInterval(t as ReturnType<typeof setInterval>),
}

/** Run `fn` every `everyMs`, never two at once; a failure is reported and the next run still happens. Returns stop(). */
export function startPeriodic(fn: () => Promise<unknown>, everyMs: number, report: (line: string) => void = toStderr, clock: IntervalClock = realClock): () => void {
  let running = false
  const timer = clock.setInterval(() => {
    if (running) return
    running = true
    void (async () => {
      try {
        await fn()
      } catch (err) {
        report(`daemon: periodic check failed: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        running = false
      }
    })()
  }, everyMs)
  ;(timer as { unref?: () => void }).unref?.()
  return () => clock.clearInterval(timer)
}
