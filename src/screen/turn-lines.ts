import { inputBox, statusLines } from './prompt-detect.ts'

// "Is the bot on a turn?", read from its screen. Three readings, loosest first; each caller
// picks one, and tests/busy-readings.test.ts pins what each says about the same screens.
//   showsTurn(pane, { spinner: false })  "esc to interrupt" anywhere: will a command typed now
//                                        wait for the turn (send-command, idle-clear, the app
//                                        API, mail doctor)
//   showsTurn(pane)                      that, or a spinner line anywhere (readiness, the
//                                        open-turn watch)
//   readScreen(pane)                     only where Claude Code itself writes, so an answer that
//                                        quotes either is not a turn; and the input box (schedules)

/** Claude Code writes it, in its footer or next to the spinner, only while a turn runs. */
const SAYS_BUSY = /esc to interrupt/i
/** A line that starts like the spinner's. */
const SPINNER_START = /^[·✢✳✶✻✽*] /

/**
 * Does Claude Code say it is on a turn? "esc to interrupt", in its footer or next to the
 * spinner, or (unless `spinner: false`) the spinner's line: `✻ Baking… (12s)`. Afterwards that
 * reads `✻ Baked for 12s`. Anywhere on the pane: an answer that quotes them counts too.
 */
export function showsTurn(pane: string, o: { spinner?: boolean } = {}): boolean {
  return SAYS_BUSY.test(pane) || (o.spinner !== false && /^[·✢✳✶✻✽*] \S.*…/m.test(pane))
}

/** The bot's screen as far as typing into it goes. */
export interface Screen {
  idle: boolean
  /** Its input box is empty: safe to type. */
  empty: boolean
  why: string
}

export const ON_A_TURN: Screen = { idle: false, empty: false, why: 'it is on a turn' }
/** `✻ Baking… (12s · …)`, and at first without the rest; stricter than showsTurn's. When done it is `✻ Baked for 12s`. */
const SPINNER = /^[·✢✳✶✻✽*] \S[^…]*…(?:\s|$)/

/** Is the bot idle at an input box, and is that box empty? `pane` was captured with escapes; null = it could not be. */
export function readScreen(pane: string | null): Screen {
  if (pane === null) return { idle: false, empty: false, why: 'its screen could not be read' }
  const box = inputBox(pane).state
  // A dialog takes the place of the box, also one nobody knows (prompt-detect.ts).
  if (box === 'absent') return { idle: false, empty: false, why: 'a prompt is open, or it is not at its input box' }
  // Only where Claude Code itself writes: an answer can quote any of this.
  const { above, footer } = statusLines(pane)
  if (footer.some(l => SAYS_BUSY.test(l)) || above.some(l => SPINNER.test(l) || (SPINNER_START.test(l) && SAYS_BUSY.test(l)))) return ON_A_TURN
  return { idle: true, empty: box === 'ready', why: box === 'ready' ? '' : 'there is unsent text in its input box' }
}
