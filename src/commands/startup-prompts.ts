// The dialogs Claude Code may show when a session starts, answered so a bot launches
// unattended: the trust-folder one (TrustAccepter, lib/bot/trust-dialog.ts) and the
// development-channels one. Used by the watchdog for every launch, and by the dashboard for a
// session it spawns.

import { realpath } from 'node:fs/promises'
import type { BotContext } from '../lib/bot/config.ts'
import { sleep } from '../lib/system/proc.ts'
import { capturePane, hasSession, sendKey } from '../lib/system/tmux.ts'
import { TrustAccepter } from '../lib/bot/trust-dialog.ts'
import { analyzePrompt, safeAnswerKeys, type PromptInfo } from '../lib/bot/prompt-detect.ts'
import { withInputLock } from './inject.ts'

// Startup prompts the harness answers so a bot launches unattended. The trust dialog is
// TrustAccepter's (lib/bot/trust-dialog.ts): accepted for this bot's own folder only. The
// development-channels one is identified by markers present TOGETHER, so ordinary output
// can't trip it, and its selected default takes a bare Enter.
//
// This is what makes a bot AUTONOMOUS: see the permissions warning in docs/SECURITY.md.
export interface StartupPrompt {
  name: string
  /** True only when this specific confirm dialog is on screen. */
  matches: (pane: string) => boolean
  /** Log a miss if it never appears: the bot may be stuck. */
  warnIfMissing: (target: StartupTarget) => boolean
  /** The keys that answer it; default a bare Enter. Null = no safe answer readable: press nothing. */
  answer?: (pane: string) => Array<'Down' | 'Enter'> | null
}

export const STARTUP_PROMPTS: StartupPrompt[] = [
  {
    // --dangerously-load-development-channels shows it on every launch.
    name: 'development-channels',
    // Claude Code's own dialog: the warning as its first line, then its text, the selected first
    // option "I am using this for local development", and the "Enter to confirm" footer. Nothing
    // else: text that quotes the warning inside a tool prompt must never get an Enter.
    matches: p => {
      const lines = p.replace(/\s+$/, '').split('\n') // a pane read has blank rows below the dialog
      let from = -1
      lines.forEach((l, i) => { if (/^\s*WARNING: Loading development channels\s*$/.test(l)) from = i })
      if (from < 0) return false
      const dialog = lines.slice(from)
      const body = dialog.join('\n')
      if (/Do you want to|Would you like to|Bash command|Edit file|Create file|Write file/i.test(body)) return false
      const selected = dialog.filter(l => /^\s*❯\s*\d+[.)]\s/.test(l))
      const footers = dialog.filter(l => /enter to /i.test(l))
      return dialog.length <= 16 && selected.length === 1 && /^\s*❯\s*1[.)]\s+I am using this for local development\s*$/.test(selected[0]!) && footers.length === 1 && /enter to confirm/i.test(footers[0]!)
    },
    warnIfMissing: t => t.botCmd.includes('--dangerously-load-development-channels'),
  },
  {
    // Claude Code offers to use the person's own Chrome ("Claude in Chrome"). Bots use the headless
    // browser tools, so the answer is always No — never a grant. New bots also launch with
    // --no-chrome, which stops it being asked; this covers a bot launched without it.
    name: 'browser-connect',
    matches: p => analyzePrompt(p).kind === 'browser-connect' && safeAnswerKeys(p) !== null,
    answer: safeAnswerKeys,
    warnIfMissing: () => false,
  },
]

const ACCEPT_POLLS = 40
/** How long to keep looking for a prompt the launch is known to raise (2 minutes). A relaunch on a
 *  loaded machine can show it long after the first 20 seconds. Ends as soon as it is answered. */
const ACCEPT_POLLS_EXPECTED = 240
const ACCEPT_POLL_MS = 500

/** The pane operations autoAcceptStartupPrompts needs; injected so it is testable without tmux. */
export interface StartupPane {
  capture: (history?: boolean) => Promise<string | null>
  sendKey: (key: 'Up' | 'Down' | 'Enter') => Promise<void>
  /** Is THIS launch's agent still running? */
  alive: () => boolean | Promise<boolean>
  sleep: (ms: number) => Promise<void>
  /** Run it while nothing else presses keys here; null = something else does. */
  hold?: <T>(fn: () => Promise<T>) => Promise<T | null>
}

/** The session being started: the folder it runs in, how it was launched, its tmux session. */
export type StartupTarget = Pick<BotContext, 'botDir' | 'botCmd' | 'tmuxSession'>

// Poll the session's own pane and answer each startup dialog as it appears. Stops when this
// launch's agent exits, or two pollers would answer the next launch's dialogs; with no
// `prompts` besides the trust dialog, as soon as that is accepted. `log` must not write to the
// pane: a line over a dialog damages what this reads.
export async function autoAcceptStartupPrompts(
  ctx: StartupTarget,
  log: (line: string) => Promise<void>,
  io: StartupPane,
  o: {
    prompts?: StartupPrompt[]
    polls?: number
    /** Told once when, at the end, the session still sits on a question no one here answers
     *  (one of Claude Code's, e.g. the .mcp.json approval): the bot is deaf until a person does. */
    onUnanswered?: (prompt: PromptInfo) => Promise<void>
  } = {},
): Promise<void> {
  const prompts = o.prompts ?? STARTUP_PROMPTS
  const polls = o.polls ?? ACCEPT_POLLS
  // The dialog shows the resolved path, so compare against that.
  const dir = await realpath(ctx.botDir).catch(() => ctx.botDir)
  let sent = false
  const press = async (key: 'Up' | 'Down' | 'Enter') => { sent = true; await io.sendKey(key) }
  const trust = new TrustAccepter({ capture: io.capture, sendKey: press, alive: io.alive, pause: io.sleep }, dir)

  const hold = io.hold ?? (<T>(fn: () => Promise<T>): Promise<T | null> => fn())
  const pressed = new Set<string>()
  const accepted = new Set<string>()
  let exited = false
  const expected = prompts.filter(p => p.warnIfMissing(ctx))
  const budget = () => (o.polls === undefined && expected.some(p => !accepted.has(p.name)) ? Math.max(polls, ACCEPT_POLLS_EXPECTED) : polls)
  let polled = 0
  for (let waited = 0; waited < budget(); waited++) {
    polled++
    // Sleep FIRST: the pane scroll before launch has to reach tmux before we read it.
    await io.sleep(ACCEPT_POLL_MS)
    if (!(await io.alive())) {
      exited = true
      break
    }
    // A person may be answering it from the dashboard: look again later.
    const went = await hold(async (): Promise<'gone' | 'on'> => {
      sent = false
      const pane = await io.capture()
      if (pane === null) return 'gone'
      const step = await trust.step(pane)
      if (step === 'accepted') {
        await log('auto-accepted the trust-folder prompt (dialog closed, agent running)')
        if (!prompts.length) return 'gone' // nothing else to answer
        waited = 0 // the next dialog only starts now; give it the whole budget
      }
      for (const prompt of step === 'open' ? [] : prompts) {
        if (accepted.has(prompt.name)) continue
        const open = prompt.matches(pane)
        if (open && !pressed.has(prompt.name)) {
          for (const key of prompt.answer?.(pane) ?? ['Enter']) await press(key)
          pressed.add(prompt.name)
        } else if (!open && pressed.has(prompt.name)) {
          accepted.add(prompt.name)
          await log(`auto-accepted the ${prompt.name} prompt`)
        }
      }
      // What was answered stays on screen for a moment, and is not for anyone else to answer.
      if (sent) await io.sleep(ACCEPT_POLL_MS)
      return 'on'
    })
    if (went === 'gone') return
  }

  // Still on a question none of the above answers: nothing reaches the bot until a person does.
  if (!exited && o.onUnanswered) {
    const pane = await io.capture()
    const info = pane === null ? null : analyzePrompt(pane)
    if (info?.blocked && info.kind !== 'folder-trust' && !prompts.some(p => p.matches(pane!))) await o.onUnanswered(info)
  }

  const problem = trust.warning()
  if (problem) {
    await log(
      `auto_accept: ⚠️ TRUST-FOLDER PROMPT NOT ACCEPTED — ${problem}. ` +
        (exited
          ? 'The agent exited.'
          : `The agent is NOT up until someone answers it: tmux attach -t ${ctx.tmuxSession}`),
    )
  }
  for (const prompt of prompts) {
    if (pressed.has(prompt.name) && !accepted.has(prompt.name)) {
      await log(`auto_accept: pressed Enter on the ${prompt.name} prompt but did not see it close${exited ? ' (the agent exited)' : ' (agent may be stuck awaiting manual confirm)'}`)
    } else if (!exited && !accepted.has(prompt.name) && prompt.warnIfMissing(ctx)) {
      await log(`auto_accept: gave up after ${polled}x${ACCEPT_POLL_MS / 1000}s without seeing the ${prompt.name} prompt (agent may be stuck awaiting manual confirm)`)
    }
  }
}

/**
 * autoAcceptStartupPrompts' pane, backed by a tmux session. alive: default, the session exists.
 * stateDir: a bot's, so a key is never pressed while something else types there (inject.ts).
 */
export function tmuxStartupPane(session: string, o: { alive?: () => boolean | Promise<boolean>; stateDir?: string } = {}): StartupPane {
  const stateDir = o.stateDir
  return {
    ...(stateDir ? { hold: <T>(fn: () => Promise<T>) => withInputLock(stateDir, fn, 0) } : {}),
    capture: async history => ((await hasSession(session)) ? capturePane(session, history ? { scrollbackLines: 80 } : {}) : null),
    sendKey: key => sendKey(session, key),
    alive: o.alive ?? (() => hasSession(session)),
    sleep: async ms => void (await sleep(ms)),
  }
}
