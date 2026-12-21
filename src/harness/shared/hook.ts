// One call of a program's lifecycle hook: hand over what waits in the agent inbox, and write down busy or idle.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../../lib/core/atomic-write.ts'
import { AGENT_INBOX, archivePending, type Pending, readPending } from './agent-inbox.ts'
import type { TurnState } from './turn-state.ts'

export interface HookAnswer {
  /** What the hook prints for agy. */
  out: Record<string, unknown>
  /** The state to write, or none for an event that says nothing about it. */
  state?: TurnState
  /** Messages handed over: move them out of the inbox. */
  take: string[]
}

/** What differs between the tools whose hooks hand over the agent inbox (Antigravity, Grok Build). */
export interface HookKind {
  decide: (event: string, payload: Record<string, unknown>, pending: Pending[], now: number) => HookAnswer
  /** The state file the hook writes, in the bot's .watchdog folder. */
  stateFile: string
  /** The events that can hand messages over: only for these is the inbox read. */
  handsOver: string[]
  /** Optionally hold a handoff in the inbox until a later hook confirms it. */
  deferArchive?: (inbox: string, payload: Record<string, unknown>) => ((names: string[]) => void) | undefined
}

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
    const handsOver = kind.handsOver.includes(event)
    const defer = handsOver ? kind.deferArchive?.(inbox, payload) : undefined
    const pending = handsOver ? readPending(inbox) : []
    const ans = kind.decide(event, payload, pending, now)
    if (ans.state) {
      mkdirSync(stateDir, { recursive: true })
      writeFileAtomicSync(join(stateDir, kind.stateFile), `${JSON.stringify(ans.state)}\n`)
    }
    if (defer) {
      if (ans.take.length) defer(ans.take)
      return JSON.stringify(ans.out)
    }
    const handed = archivePending(inbox, ans.take)
    // Only what was really claimed is handed over.
    if (handed.length !== ans.take.length) return JSON.stringify(kind.decide(event, payload, pending.filter(p => handed.includes(p.name)), now).out)
    return JSON.stringify(ans.out)
  } catch {
    return '{}'
  }
}
