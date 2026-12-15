// "Restart when idle": bots that run old code are restarted one at a time, each only once its
// session is idle. The dashboard queues them; this decides when each one goes.
//
// Pure decisions (which bot may go now) live in `nextToRestart`; `RestartQueue` holds the
// queue and takes its clock, pane reader and restarter from the caller, so a test drives it
// with a fake clock and never sleeps.

import { paneTypable } from '../lib/bot/pane-free.ts'

/**
 * The wait between one restart and the next. Restarting Telegram bots as a wave takes them all
 * deaf (their channel plugins start at once and lose a shared install race), so each restarted
 * bot gets this long to come up and connect before the next one is touched.
 */
export const SETTLE_MS = 4 * 60 * 1000

/** How often a waiting queue looks at its bots again. */
export const CHECK_EVERY_MS = 5_000

export type QueueState = 'waiting' | 'restarting'

/**
 * Pure: the first queued bot that may be restarted now, or null. Never while one is already
 * restarting or inside the settle gap, and never a busy pane, an open question or someone's draft:
 * only at Claude Code's empty input box (paneTypable), so a question in words nobody here knows
 * holds it too. `paneOf` gives the screen captured with escapes.
 */
export function nextToRestart(o: {
  queue: readonly string[]
  restarting: boolean
  now: number
  notBefore: number
  paneOf: (bot: string) => string | null
  /** False for a bot running another agent tool (BOT_HARNESS), which draws no input box. Absent = Claude Code. */
  claudeCodeOf?: (bot: string) => boolean
  /** True for a bot that is asleep (sleep-state.ts): its agent is stopped, so there is no screen to wait for. */
  asleepOf?: (bot: string) => boolean
}): string | null {
  if (o.restarting || o.now < o.notBefore) return null
  return o.queue.find(bot => o.asleepOf?.(bot) === true || paneTypable(o.paneOf(bot), { claudeCode: o.claudeCodeOf?.(bot) ?? true }) === 'free') ?? null
}

export interface RestartQueueDeps {
  now: () => number
  /** The bot's screen, captured with escapes, or null when it cannot be read. */
  paneOf: (bot: string) => Promise<string | null>
  /** False when the bot runs another agent tool than Claude Code (BOT_HARNESS). Absent = Claude Code. */
  claudeCode?: (bot: string) => Promise<boolean>
  /** True when the bot is asleep: restarted without looking at its screen, as before the input-box check. Absent = never. */
  asleep?: (bot: string) => Promise<boolean>
  /** Restart it (the same path as `seeyourai bot restart`). */
  restart: (bot: string) => Promise<unknown>
  settleMs?: number
}

export class RestartQueue {
  private queue: string[] = []
  private restarting: string | null = null
  private notBefore = 0
  private ticking = false
  constructor(private readonly d: RestartQueueDeps) {}

  /** Queue a bot (idempotent). */
  add(bot: string): void {
    if (bot !== this.restarting && !this.queue.includes(bot)) this.queue.push(bot)
  }

  /** Take a bot out again. A restart already under way is not stopped. */
  cancel(bot: string): void {
    this.queue = this.queue.filter(b => b !== bot)
  }

  stateOf(bot: string): QueueState | null {
    return bot === this.restarting ? 'restarting' : this.queue.includes(bot) ? 'waiting' : null
  }

  get pending(): boolean {
    return this.queue.length > 0 || this.restarting !== null
  }

  /** Look once: restart the next bot that is idle, if the gap since the last restart has passed. */
  async tick(): Promise<string | null> {
    if (this.ticking || this.restarting || !this.queue.length) return null
    this.ticking = true
    try {
      const now = this.d.now()
      if (now < this.notBefore) return null
      const panes = new Map<string, string | null>()
      const claude = new Map<string, boolean>()
      const asleep = new Map<string, boolean>()
      for (const b of this.queue) {
        panes.set(b, await this.d.paneOf(b).catch(() => null))
        claude.set(b, this.d.claudeCode ? await this.d.claudeCode(b).catch(() => true) : true)
        asleep.set(b, this.d.asleep ? await this.d.asleep(b).catch(() => false) : false)
      }
      const bot = nextToRestart({
        queue: this.queue, restarting: false, now, notBefore: this.notBefore,
        paneOf: b => panes.get(b) ?? null, claudeCodeOf: b => claude.get(b) ?? true, asleepOf: b => asleep.get(b) ?? false,
      })
      if (!bot) return null
      this.queue = this.queue.filter(b => b !== bot)
      this.restarting = bot
      try {
        await this.d.restart(bot)
      } catch { /* the gap still applies: whatever went wrong, do not go on to the next at once */ }
      this.restarting = null
      this.notBefore = this.d.now() + (this.d.settleMs ?? SETTLE_MS)
      return bot
    } finally {
      this.ticking = false
    }
  }
}

/** The dashboard's one queue (a daemon restarts its bots from one place, one at a time). */
let shared: RestartQueue | null = null
let timer: ReturnType<typeof setInterval> | null = null

export const sharedRestartQueue = (): RestartQueue | null => shared

/** Create the queue on first use, and keep it looking at its bots while anything waits. */
export function useSharedRestartQueue(make: () => RestartQueue): RestartQueue {
  shared ??= make()
  const q = shared
  if (!timer) {
    timer = setInterval(() => {
      void q.tick().catch(() => {})
      if (!q.pending && timer) { clearInterval(timer); timer = null }
    }, CHECK_EVERY_MS)
    timer.unref?.()
  }
  return q
}
