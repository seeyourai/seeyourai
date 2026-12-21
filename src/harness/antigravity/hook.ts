// `seeyourai internal agy-hook <event> <botDir>`: an Antigravity bot's lifecycle hook. agy runs it
// with the event's JSON on stdin and reads one JSON answer from stdout (harness/antigravity/program.ts
// says what it answers). It hands over what waits in the bot's agent inbox and records busy or
// idle. Never a failure: whatever goes wrong, agy gets `{}` and carries on, and the message stays
// in the inbox for the next hook.

import { AGY_STATE, decideAgyHook } from './program.ts'
import { type HookKind, runHook } from '../shared/hook.ts'

const AGY_HOOKS: HookKind = { decide: decideAgyHook, stateFile: AGY_STATE, handsOver: ['PreInvocation', 'Stop'] }

export const runAgyHook = (event: string, botDir: string, stdin: string, now: number = Date.now()): string => runHook(AGY_HOOKS, event, botDir, stdin, now)

export async function cmdAgyHook(args: string[]): Promise<void> {
  const [event, botDir] = args
  if (!event || !botDir) {
    process.stdout.write('{}\n')
    return
  }
  const stdin = await Bun.stdin.text().catch(() => '')
  process.stdout.write(`${runAgyHook(event, botDir, stdin)}\n`)
}
