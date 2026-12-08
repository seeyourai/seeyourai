// `seeyourai internal agy-hook <event> <botDir>`: an Antigravity bot's lifecycle hook. agy runs it
// with the event's JSON on stdin and reads one JSON answer from stdout (lib/harness/antigravity.ts
// says what it answers). It hands over what waits in the bot's agent inbox and records busy or
// idle. Never a failure: whatever goes wrong, agy gets `{}` and carries on, and the message stays
// in the inbox for the next hook.

import { mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { AGENT_INBOX, AGY_STATE, DELIVERED, decideAgyHook, type HookAnswer, type Pending } from '../lib/harness/antigravity.ts'

/** What waits in the agent inbox, oldest first. A file that is not a message is left alone. */
export function readPending(inbox: string): Pending[] {
  let names: string[]
  try {
    names = readdirSync(inbox).filter(n => n.endsWith('.json') && !n.startsWith('.')).sort()
  } catch {
    return []
  }
  const out: Pending[] = []
  for (const name of names) {
    try {
      const v = JSON.parse(readFileSync(join(inbox, name), 'utf8')) as { source?: unknown; content?: unknown; meta?: unknown }
      if (typeof v.content !== 'string') continue
      const meta: Record<string, string> = {}
      if (v.meta && typeof v.meta === 'object') for (const [k, x] of Object.entries(v.meta)) meta[k] = String(x)
      out.push({ name, source: typeof v.source === 'string' ? v.source : 'seeyourai', content: v.content, meta })
    } catch {
      // half-written or not ours: the next hook looks again
    }
  }
  return out
}

/** What differs between the tools whose hooks hand over the agent inbox (Antigravity, Grok Build). */
export interface HookKind {
  decide: (event: string, payload: Record<string, unknown>, pending: Pending[], now: number) => HookAnswer
  /** The state file the hook writes, in the bot's .watchdog folder. */
  stateFile: string
  /** The events that can hand messages over: only for these is the inbox read. */
  handsOver: string[]
}

const AGY_HOOKS: HookKind = { decide: decideAgyHook, stateFile: AGY_STATE, handsOver: ['PreInvocation', 'Stop'] }

/** One hook call: returns what to print. `now` and the stdin text come in, so a test drives it. */
export function runHook(kind: HookKind, event: string, botDir: string, stdin: string, now: number = Date.now()): string {
  try {
    let payload: Record<string, unknown> = {}
    try {
      const v = JSON.parse(stdin)
      if (v && typeof v === 'object') payload = v
    } catch {
      // no payload: still answer
    }
    const stateDir = join(botDir, '.watchdog')
    const inbox = join(stateDir, AGENT_INBOX)
    const pending = kind.handsOver.includes(event) ? readPending(inbox) : []
    const ans = kind.decide(event, payload, pending, now)
    // Claimed by rename: a message is handed over once, even if two hooks race.
    const handed: string[] = []
    if (ans.take.length) {
      const done = join(inbox, DELIVERED)
      mkdirSync(done, { recursive: true })
      for (const name of ans.take) {
        try {
          renameSync(join(inbox, name), join(done, name))
          handed.push(name)
        } catch {
          // another hook took it
        }
      }
    }
    if (ans.state) {
      mkdirSync(stateDir, { recursive: true })
      writeFileAtomicSync(join(stateDir, kind.stateFile), `${JSON.stringify(ans.state)}\n`)
    }
    // Only what was really claimed is handed over.
    if (handed.length !== ans.take.length) return JSON.stringify(kind.decide(event, payload, pending.filter(p => handed.includes(p.name)), now).out)
    return JSON.stringify(ans.out)
  } catch {
    return '{}'
  }
}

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
