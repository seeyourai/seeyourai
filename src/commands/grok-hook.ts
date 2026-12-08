// `seeyourai internal grok-hook <event> <botDir>`: a Grok Build bot's lifecycle hook. grok runs it
// with the event's JSON on stdin and reads one JSON answer from stdout (lib/harness/grok.ts says
// what it answers). Same job as agy-hook.ts: hand over what waits in the bot's agent inbox and
// record busy or idle. Never a failure: whatever goes wrong, grok gets `{}` and carries on, and the
// message stays in the inbox for the next hook.

import { decideGrokHook, GROK_HANDS_OVER, GROK_STATE } from '../lib/harness/grok.ts'
import { runHook, type HookKind } from './agy-hook.ts'

const GROK_HOOKS: HookKind = { decide: decideGrokHook, stateFile: GROK_STATE, handsOver: GROK_HANDS_OVER }

export const runGrokHook = (event: string, botDir: string, stdin: string, now: number = Date.now()): string => runHook(GROK_HOOKS, event, botDir, stdin, now)

export async function cmdGrokHook(args: string[]): Promise<void> {
  const [event, botDir] = args
  if (!event || !botDir) {
    process.stdout.write('{}\n')
    return
  }
  const stdin = await Bun.stdin.text().catch(() => '')
  process.stdout.write(`${runGrokHook(event, botDir, stdin)}\n`)
}
