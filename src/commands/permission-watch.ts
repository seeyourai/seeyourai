// Notices that an agent asks for something, for the phone and the browsers (the feed carries them:
// commands/chat-feed.ts, then web push and the Android app). One thing decides when:
//
//   - a prompt of the web channel (lib/channels/permission-log.ts) that is `pending` and not seen
//     before is OPENED: one notice per prompt (dedupe by its pid), ever;
//   - the same prompt, once it is no longer pending (answered here or somewhere else, closed because
//     the agent restarted, or shown by the transcript to be answered in the terminal: reconciled
//     here too, because no page may be open to do it), is CLOSED: the notice goes if the platform
//     lets it;
//   - an agent whose harness cannot relay prompts to the channel (an inject or provider agent, or
//     a Claude Code one without the capability) may sit on a question in its terminal. If its screen
//     shows a tool or computer-use question (lib/bot/prompt-detect.ts, what the watchdog already
//     detects) twice in a row and no relayed prompt waits, a READ-ONLY "needs input in the terminal"
//     notice is made, linking to its Terminal view. Nothing is ever typed into a pane from here.
//
//   - a relayed prompt still `pending` whose agent's screen positively shows no question open (its
//     input box is back) on two looks in a row is closed as `gone` (lib/channels/permission-screen.ts).
//
// Prompts that were already waiting when the watch first looked at an agent are taken as already
// told (a daemon restart must not tell again), and told no more but closed when they end.
//
// Only while a person could answer: where sign-in is off nobody may answer from a page, so nothing
// is announced (`canAnswer`). Who receives what is the feed's and the routes' job: the same owner
// session the answer route needs (commands/notify-routes.ts, push-routes.ts).
//
// Everything outside the process is a parameter (the clock, the screen, the transcript folder).

import { join } from 'node:path'
import { foldedFile, PERMISSIONS_FILE, type PermissionRecord } from '../lib/channels/permission-log.ts'
import { closeIfScreenClear } from '../lib/channels/permission-screen.ts'
import { reconcilePermissions } from '../lib/channels/permission-reconcile.ts'
import { terminalPrompt, type TerminalPrompt } from '../lib/bot/pane-prompt.ts'
import { chatDir } from './chat.ts'
import { declaredBot } from './bot-lifecycle.ts'
import { hasChannel } from '../lib/bot/channel-flags.ts'
import { harnessOf } from '../lib/harness/harness.ts'

/**
 * Does this agent's harness relay permission prompts to the web channel? Claude Code with `server:web`
 * loaded does (lib/channels/permission-log.ts); every other tool, and a Claude Code agent without
 * that channel, keeps its questions in its terminal. An agent not declared here is taken as relaying
 * (nothing is announced for what is not known).
 */
export async function agentRelays(home: string, bot: string, botsDir?: string): Promise<boolean> {
  const b = await declaredBot(home, bot, botsDir)
  if (!b) return true
  return harnessOf(b.raw).harness.kind === 'claude-code' && hasChannel(b.botCmd, 'server:web')
}

export type PermissionEvent =
  | { kind: 'permission'; bot: string; pid: string; tool: string; inputPreview: string; at: string }
  | { kind: 'permission-closed'; bot: string; pid: string; at: string }
  | { kind: 'terminal'; bot: string; pid: string; summary: string; at: string }
  | { kind: 'terminal-closed'; bot: string; pid: string; at: string }

export interface PermissionWatchDeps {
  home: string
  /** A bot's working folder (for its transcript); null = unknown. */
  botDir: (bot: string) => Promise<string | null>
  /** Whether a signed-in owner could answer a prompt here (sign-in is on). */
  canAnswer: () => Promise<boolean>
  now?: () => number
  /** Where Claude Code keeps transcripts (tests point it at a temp folder). */
  projects?: string
  /** Whether this agent's harness relays its prompts to the channel (Claude Code with the web channel). Only an agent that does NOT may get a terminal notice. Absent: none can. */
  relays?: (bot: string) => Promise<boolean>
  /** The agent's screen, or null when it has none (not running, no tmux). Absent: no terminal notices. */
  pane?: (bot: string) => Promise<string | null>
  /** How often a transcript is checked while prompts wait, and a screen looked at. */
  reconcileMs?: number
  paneMs?: number
  /** How often the screen is looked at while a relayed prompt waits (default permission-screen.ts CLEAR_PANE_MS). */
  clearMs?: number
}

export interface PermissionWatch {
  /** What is new since the last call, for these bots. */
  poll(bots: readonly string[]): Promise<PermissionEvent[]>
}

interface BotState {
  /** pid -> told (open) or ended (closed). */
  seen: Map<string, 'open' | 'closed'>
  baselined: boolean
  lastReconcile: number
  lastPane: number
  /** The terminal question being watched: its key, how many looks in a row showed it, and whether it was told. */
  term: { key: string; looks: number; told: boolean; pid: string } | null
}

export const RECONCILE_MS = 3_000
export const PANE_MS = 10_000
/** Looks in a row that must show a terminal question before it is told (the relayed prompt's record may not be written yet). */
export const TERMINAL_LOOKS = 2


export function createPermissionWatch(d: PermissionWatchDeps): PermissionWatch {
  const now = d.now ?? Date.now
  const states = new Map<string, BotState>()
  const stateOf = (bot: string): BotState => {
    let s = states.get(bot)
    if (!s) states.set(bot, (s = { seen: new Map(), baselined: false, lastReconcile: -Infinity, lastPane: -Infinity, term: null }))
    return s
  }

  async function pollBot(bot: string, answerable: boolean, out: PermissionEvent[]): Promise<void> {
    const s = stateOf(bot)
    const at = new Date(now()).toISOString()
    const dir = chatDir(d.home, bot)
    let records: PermissionRecord[] = foldedFile(join(dir, PERMISSIONS_FILE))
    // A prompt answered in the terminal is closed in the file by whoever looks: this is the one that always looks.
    if (records.some(r => r.state === 'pending' || r.state === 'answered') && now() - s.lastReconcile >= (d.reconcileMs ?? RECONCILE_MS)) {
      s.lastReconcile = now()
      const botDir = await d.botDir(bot)
      if (botDir) records = reconcilePermissions(dir, botDir, { projects: d.projects, now: () => new Date(now()) })
    }
    if (d.pane) { const pane = d.pane; records = await closeIfScreenClear(dir, records, () => pane(bot), { now, everyMs: d.clearMs }) }
    if (!s.baselined) {
      s.baselined = true
      for (const r of records) s.seen.set(r.pid, r.state === 'pending' ? 'open' : 'closed')
    } else {
      for (const r of records) {
        const was = s.seen.get(r.pid)
        if (r.state === 'pending') {
          if (was) continue
          s.seen.set(r.pid, 'open')
          if (answerable) out.push({ kind: 'permission', bot, pid: r.pid, tool: r.tool, inputPreview: r.input_preview, at })
        } else if (was === 'open') {
          s.seen.set(r.pid, 'closed')
          if (answerable) out.push({ kind: 'permission-closed', bot, pid: r.pid, at })
        } else if (!was) {
          s.seen.set(r.pid, 'closed') // asked and ended between two looks: never told, nothing to take away
        }
      }
    }
    // Forget old pids so the set cannot grow without end (the file keeps the newest 50 on rewrite).
    if (s.seen.size > 500) for (const pid of [...s.seen.keys()].slice(0, s.seen.size - 200)) s.seen.delete(pid)

    if (!d.pane || !d.relays) return
    if (await d.relays(bot).catch(() => true)) { s.term = null; return } // it can carry its own prompts: its screen is not ours to announce
    const relayed = records.some(r => r.state === 'pending' || r.state === 'answered')
    if (relayed) {
      // A prompt the channel carries is on its screen too: that is not a terminal-only question.
      if (s.term) { if (s.term.told && answerable) out.push({ kind: 'terminal-closed', bot, pid: s.term.pid, at }); s.term = null }
      return
    }
    if (now() - s.lastPane < (d.paneMs ?? PANE_MS)) return
    s.lastPane = now()
    const found: TerminalPrompt | null = terminalPrompt(await d.pane(bot).catch(() => null))
    if (!found) {
      if (s.term?.told && answerable) out.push({ kind: 'terminal-closed', bot, pid: s.term.pid, at })
      s.term = null
      return
    }
    if (s.term && s.term.key === found.key) s.term.looks++
    else {
      if (s.term?.told && answerable) out.push({ kind: 'terminal-closed', bot, pid: s.term.pid, at })
      s.term = { key: found.key, looks: 1, told: false, pid: `${bot}:${found.key}` }
    }
    if (!s.term.told && s.term.looks >= TERMINAL_LOOKS) {
      s.term.told = true
      if (answerable) out.push({ kind: 'terminal', bot, pid: s.term.pid, summary: found.summary, at })
    }
  }

  return {
    async poll(bots) {
      const out: PermissionEvent[] = []
      const answerable = await d.canAnswer().catch(() => false)
      for (const bot of bots) {
        try { await pollBot(bot, answerable, out) } catch { /* one agent's trouble is not the others' */ }
      }
      for (const bot of [...states.keys()]) if (!bots.includes(bot)) states.delete(bot)
      return out
    },
  }
}
