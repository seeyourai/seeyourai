// "Held: not at its input box" must not go quiet. Typing into an agent waits for Claude Code's
// empty input box (pane-free.ts paneTypable). If a Claude Code update draws that box another way,
// it is never found: every schedule waits and is dropped, and idle-clear never runs, with only a
// line in the log. So a hold for "no input box" is written down here by whatever held, and the
// tick looks at it once a minute (checkNoInputBox): held for a while, on a screen that does not
// change and with no turn running, it tells the owner once per agent and Claude Code version,
// with the version and the last lines of the screen, and the dashboard shows it (bot-trouble.ts).
//
//   <BOT_DIR>/.watchdog/no-input-box.json   NoBoxRecord: present while something is held
//   <BOT_DIR>/.watchdog/no-input-box-told   the versions already told about, one per line
//
// A turn, someone's draft or a sleeping agent is not this: those are held for a reason that ends.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inputBoxState, looksBlockedOnPrompt } from './prompt-detect.ts'
import { showsTurn } from '../claude/turn.ts'

export const NO_BOX_FILE = 'no-input-box.json'
const TOLD_FILE = 'no-input-box-told'
/** How long a hold lasts, on a still screen, before the owner is told. */
export const NO_BOX_ALERT_MS = 5 * 60_000
/** Lines of the screen put in the alert. */
const SCREEN_LINES = 8

/** What waits for the input box. */
export type HeldWhat = 'schedules' | 'idle-clear'

export interface NoBoxRecord {
  /** When the first hold of this run was noted (ms). */
  since: number
  held: HeldWhat[]
  /** A hash of the screen the tick last saw, and since when it has looked like that (ms). */
  screen?: string
  stillSince?: number
  /** Told the owner: when, and for which version. The dashboard shows it while the record lasts. */
  toldAt?: number
  version?: string
}

const SGR = /\x1b\[[0-9;:]*m/g
const recordPath = (stateDir: string) => join(stateDir, NO_BOX_FILE)

export function readNoBox(stateDir: string): NoBoxRecord | null {
  try {
    const o = JSON.parse(readFileSync(recordPath(stateDir), 'utf8')) as NoBoxRecord
    return o && typeof o.since === 'number' && Array.isArray(o.held) ? o : null
  } catch {
    return null
  }
}

function write(stateDir: string, r: NoBoxRecord): void {
  try {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(recordPath(stateDir), JSON.stringify(r))
  } catch {
    // Unwritable: nothing to alert from, which is what happened before this file existed.
  }
}

/** A hold for "no input box" (not a turn, not a draft): note it, so the tick can tell the owner if it lasts. */
export function noteNoBox(stateDir: string, what: HeldWhat, now: number): void {
  const r = readNoBox(stateDir)
  if (r?.held.includes(what)) return
  write(stateDir, r ? { ...r, held: [...r.held, what] } : { since: now, held: [what] })
}

/** The box was found: whatever was held is not any more. */
export function noBoxOver(stateDir: string): void {
  try {
    rmSync(recordPath(stateDir), { force: true })
    // The box is back: a later hold, on the same Claude Code version too, may tell the owner again.
    rmSync(join(stateDir, TOLD_FILE), { force: true })
  } catch {
    // gone already
  }
}

const told = (stateDir: string): string[] => {
  try {
    return readFileSync(join(stateDir, TOLD_FILE), 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** The last non-blank lines of a screen, without escapes. */
export function lastLines(screen: string, n = SCREEN_LINES): string {
  return screen.replace(SGR, '').split('\n').map(l => l.trimEnd()).filter(l => l.trim()).slice(-n).join('\n')
}

export function noBoxMessage(bot: string, r: NoBoxRecord, version: string | undefined, screen: string, now: number): string {
  const mins = Math.round((now - r.since) / 60_000)
  const what = r.held.map(h => (h === 'schedules' ? 'its schedules' : 'idle-clear')).join(' and ')
  return (
    `⚠️ seeyourai: ${bot}: ${what} ${r.held.length > 1 || r.held[0] === 'schedules' ? 'have' : 'has'} been held for ${mins} min because Claude Code's input box is not found on its screen, ` +
    `and nothing is typed into it until it is. Claude Code ${version ?? 'version unknown'}. If the screen below shows an ordinary empty input box, ` +
    `this Claude Code draws it in a way seeyourai does not read yet, and schedules waiting over an hour are dropped. Last lines of its screen:\n${lastLines(screen)}`
  )
}

export interface NoBoxCheckDeps {
  stateDir: string
  bot: string
  now: () => number
  /** The agent's screen, captured with escapes; null when it cannot be read. */
  screen: () => Promise<string | null>
  /** The Claude Code version it runs; undefined when unknown. Only asked when about to tell. */
  version: () => Promise<string | undefined>
  /** The operator alert (ops-alert.ts). `dedupKey` names the agent and the version. */
  alert: (message: string, dedupKey: string) => Promise<boolean>
  log: (m: string) => Promise<void> | void
}

export type NoBoxCheck = 'none' | 'box-back' | 'known-question' | 'moving' | 'waiting' | 'told' | 'told-before'

/** Once a minute, for an awake agent on Claude Code. Does nothing unless a hold was noted. */
export async function checkNoInputBox(d: NoBoxCheckDeps): Promise<NoBoxCheck> {
  const r = readNoBox(d.stateDir)
  if (!r) return 'none'
  const screen = await d.screen()
  if (screen === null) return 'waiting'
  if (inputBoxState(screen) !== 'absent') {
    noBoxOver(d.stateDir)
    return 'box-back'
  }
  const now = d.now()
  const plain = screen.replace(SGR, '')
  // A question seeyourai knows: it waits for a person, and the dashboard already says so (bot-readiness.ts).
  if (looksBlockedOnPrompt(plain)) return 'known-question'
  const hash = createHash('sha1').update(plain).digest('hex')
  // On a turn, or the screen changed since the last look: it is doing something, so not stuck yet.
  if (showsTurn(plain) || hash !== r.screen) {
    write(d.stateDir, { ...r, screen: hash, stillSince: now })
    return 'moving'
  }
  if (r.toldAt !== undefined) return 'told-before'
  if (now - r.since < NO_BOX_ALERT_MS || now - (r.stillSince ?? now) < NO_BOX_ALERT_MS) return 'waiting'
  const version = await d.version().catch(() => undefined)
  const v = version ?? 'unknown'
  write(d.stateDir, { ...r, toldAt: now, version: v })
  if (told(d.stateDir).includes(v)) return 'told-before'
  try {
    writeFileSync(join(d.stateDir, TOLD_FILE), [...told(d.stateDir), v].join('\n') + '\n')
  } catch {
    // Unwritable: it may be told again for this version, which is noisy but not wrong.
  }
  await d.log(`input box not found for ${Math.round((now - r.since) / 60_000)} min on a still screen (Claude Code ${v}): telling the owner`)
  await d.alert(noBoxMessage(d.bot, r, version, screen, now), `no_input_box_${d.bot}_${v}`)
  return 'told'
}
