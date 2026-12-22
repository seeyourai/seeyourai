// Starting an agent's program and keeping it up, for the programs other than Claude Code (session/watchdog.ts runs that one itself).

import type { BotContext } from '../agents/index.ts'
import type { HarnessKind } from '../lib/core/harness-kinds.ts'
import type { Logger } from '../lib/core/log.ts'
import { runAgyOnce } from './antigravity/run.ts'
import { runCodexOnce } from './codex/run.ts'
import { runGrokOnce } from './grok/run.ts'
import { runPiOnce } from './pi/run.ts'
import { runSdkOnce, type SdkOnceOpts } from './claude-sdk/run.ts'

export interface RunOpts {
  staggerMs?: number
  screen?: () => Promise<string | null>
  sdk?: SdkOnceOpts
  /** Answers a trust question its owner already granted (session/open-question.ts); the session passes it in. */
  answerTrust?: () => Promise<boolean>
}

type Run = (ctx: BotContext, log: Logger, fastExits: number, o: RunOpts) => Promise<number>

const RUNS: Record<Exclude<HarnessKind, 'claude-code'>, Run> = {
  antigravity: (ctx, log, fastExits, { staggerMs, screen }) => runAgyOnce(ctx, log, fastExits, { staggerMs, screen }),
  grok: (ctx, log, fastExits, { staggerMs, screen, answerTrust }) => runGrokOnce(ctx, log, fastExits, { staggerMs, screen, answerTrust }),
  codex: (ctx, log, fastExits, { screen }) => runCodexOnce(ctx, log, fastExits, { screen }),
  pi: (ctx, log, fastExits, { screen }) => runPiOnce(ctx, log, fastExits, { screen }),
  'claude-agent-sdk': (ctx, log, fastExits, { sdk }) => runSdkOnce(ctx, log, fastExits, sdk),
}

/** One run of the agent's program, from start to exit: its exit code. Undefined for Claude Code. */
export function runHarness(ctx: BotContext, log: Logger, fastExits: number, o: RunOpts): Promise<number> | undefined {
  return ctx.harness && ctx.harness !== 'claude-code' ? RUNS[ctx.harness](ctx, log, fastExits, o) : undefined
}

export type { SdkOnceOpts }
// The one instructions file written for the programs that do not read Claude Code's rules.
export { expandImports, fenceAfter, importPieces, removeRulesBlocks, trackedGenerated, untrackGenerated } from './shared/assemble-instructions.ts'
export { bytesOf, cutTo, fitPieces, leftOutWhy, withoutSecrets } from './shared/fit-instructions.ts'
// Claude Code on a local model: refused when its settings would reach the owner's login, and its own config folder made ready.
export { assertProviderLaunchable, seedProviderConfig } from './claude-code/local-model-launch.ts'
