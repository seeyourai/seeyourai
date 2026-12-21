// The Claude Agent SDK runner's queue, on disk, so a crash or a stop never silently loses work
// nor blindly replays it. One folder per state under `.watchdog/sdk-queue/`:
//
//   queued/<name>.json              taken from the agent inbox (a rename: the channel server's
//                                   write is the durable acceptance, and it is never copied)
//   submitted/<turn>/<name>.json    handed to the SDK as one turn, no result yet
//   done/<turn>/                    that turn's result came back (a few are kept)
//   interrupted/<turn>/             submitted when a runner ended: its tools may already have
//                                   acted, so it is never resubmitted on its own; `retry` puts
//                                   it back in queued/ on the owner's word
//
// Every move is a rename within one filesystem. Names sort in arrival order (agent-inbox.ts).

import { type Pending } from '../shared/agent-inbox.ts'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const STATES = ['queued', 'submitted', 'done', 'interrupted'] as const
type QState = (typeof STATES)[number]

/** How many finished turns are kept, for a look afterwards. */
export const DONE_KEPT = 20

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter(n => !n.startsWith('.')).sort()
  } catch {
    return []
  }
}

function parse(name: string, text: string): Pending | null {
  try {
    const v = JSON.parse(text) as { source?: unknown; content?: unknown; meta?: unknown }
    if (typeof v.content !== 'string') return null
    const meta: Record<string, string> = {}
    if (v.meta && typeof v.meta === 'object') for (const [k, x] of Object.entries(v.meta)) meta[k] = String(x)
    return { name, source: typeof v.source === 'string' ? v.source : 'seeyourai', content: v.content, meta }
  } catch {
    return null
  }
}

export class SdkQueue {
  constructor(readonly root: string, readonly inbox: string) {
    for (const s of STATES) mkdirSync(join(root, s), { recursive: true })
    mkdirSync(inbox, { recursive: true })
  }

  private dir(s: QState, ...more: string[]): string {
    return join(this.root, s, ...more)
  }

  /** Move every complete message in the inbox into queued/. Returns how many. Half-written ones wait. */
  intake(): number {
    let n = 0
    for (const name of list(this.inbox)) {
      if (!name.endsWith('.json')) continue
      let text: string
      try {
        text = readFileSync(join(this.inbox, name), 'utf8')
      } catch {
        continue
      }
      if (!parse(name, text)) continue
      try {
        renameSync(join(this.inbox, name), this.dir('queued', name))
        n++
      } catch {
        // another consumer took it, or it went away: not ours
      }
    }
    return n
  }

  queued(): Pending[] {
    return this.read(this.dir('queued'))
  }

  private read(dir: string): Pending[] {
    const out: Pending[] = []
    for (const name of list(dir)) {
      try {
        const p = parse(name, readFileSync(join(dir, name), 'utf8'))
        if (p) out.push(p)
      } catch {
        // gone
      }
    }
    return out
  }

  /** Move everything queued into submitted/<turn>/ and return it; empty = nothing to do. */
  submit(turn: string): Pending[] {
    const items = this.queued()
    if (!items.length) return []
    mkdirSync(this.dir('submitted', turn), { recursive: true })
    const moved: Pending[] = []
    for (const p of items) {
      try {
        renameSync(this.dir('queued', p.name), this.dir('submitted', turn, p.name))
        moved.push(p)
      } catch {
        // gone
      }
    }
    if (!moved.length) rmSync(this.dir('submitted', turn), { recursive: true, force: true })
    return moved
  }

  /** The turn's result came back. */
  complete(turn: string): void {
    try {
      renameSync(this.dir('submitted', turn), this.dir('done', turn))
    } catch {
      return
    }
    const done = list(this.dir('done'))
    for (const old of done.slice(0, Math.max(0, done.length - DONE_KEPT))) rmSync(this.dir('done', old), { recursive: true, force: true })
  }

  /** The turn's result was a failure: its messages were not answered, so hold them for a retry. */
  hold(turn: string): void {
    try {
      renameSync(this.dir('submitted', turn), this.dir('interrupted', turn))
    } catch {
      // gone
    }
  }

  /** At a start: every turn still submitted was cut off. Returns those turns. */
  recover(): string[] {
    const turns = list(this.dir('submitted'))
    for (const t of turns) {
      try {
        renameSync(this.dir('submitted', t), this.dir('interrupted', t))
      } catch {
        // gone
      }
    }
    return turns
  }

  interruptedTurns(): string[] {
    return list(this.dir('interrupted'))
  }

  /** The owner asked: put interrupted turns' messages back in the queue. Returns how many messages. */
  retry(): number {
    let n = 0
    for (const t of this.interruptedTurns()) {
      for (const name of list(this.dir('interrupted', t))) {
        try {
          renameSync(this.dir('interrupted', t, name), this.dir('queued', name))
          n++
        } catch {
          // gone
        }
      }
      rmSync(this.dir('interrupted', t), { recursive: true, force: true })
    }
    return n
  }

  /** Drop interrupted turns without running them. */
  discardInterrupted(): number {
    const turns = this.interruptedTurns()
    for (const t of turns) rmSync(this.dir('interrupted', t), { recursive: true, force: true })
    return turns.length
  }

  counts(): { queued: number; submitted: number; interrupted: number } {
    return { queued: list(this.dir('queued')).length, submitted: list(this.dir('submitted')).length, interrupted: this.interruptedTurns().length }
  }
}
