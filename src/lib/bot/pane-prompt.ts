// Is an agent's terminal sitting on a question the dashboard cannot relay? Read only: this looks at
// a screen (lib/bot/prompt-detect.ts, what the watchdog and `agent attach` already use) and says
// what KIND of question, in the words of a fixed list. Nothing from the screen itself is returned:
// a screen can hold a command, a path, anything, and the answer is given in the terminal, by the
// person. Nothing here types into a pane.

import { createHash } from 'node:crypto'
import { analyzePrompt, inputBox } from './prompt-detect.ts'

const ESC = /\x1b\[[0-9;:?]*[A-Za-z]/g

export interface TerminalPrompt {
  kind: 'tool-permission' | 'computer-use-access'
  /** One plain sentence about what it asks for: from a fixed list, never the screen's text. */
  summary: string
  /** Changes when the question does (a hash of the screen's own question; not shown). */
  key: string
}

const SUMMARY: Record<TerminalPrompt['kind'], string> = {
  'tool-permission': 'It is waiting for your Allow or Deny on its screen.',
  'computer-use-access': 'It asks for access to control this computer, on its screen.',
}

const TAIL_LINES = 20
const SHAPE_LINES = 10
/** A numbered option with the cursor on it: `❯ 1. Yes`, `> 1) Yes`, `› 1. Allow`. */
const CURSOR_OPTION = /^\s*[❯>›]\s*\d+[.)]\s+\S/
const OTHER_OPTION = /^\s*\d+[.)]\s+\S/
/** What a dialog's footer says. */
const DIALOG_FOOTER = /\b(Enter|Return)\b[^\n]*\b(confirm|select|submit|choose|accept)\b|\bEsc\b[^\n]*\b(cancel|exit|go back|reject|deny)\b/i
/** What a computer-use request says (not a bare "grant ... access", which any reply can say). */
const COMPUTER_USE = /request_access|control your (computer|desktop|screen)|computer.use/i

/**
 * Does the bottom of the screen have the SHAPE of a dialog: two or more numbered options with the
 * cursor on one, and an Enter/Esc footer, all within the last lines? An agent's own words ("Do you
 * want to proceed with step 2?", "I'll grant read access") have neither, whatever tool it is.
 */
function dialogShape(plainLines: string[]): boolean {
  const tail = plainLines.filter(l => l.trim()).slice(-SHAPE_LINES)
  return tail.some(l => CURSOR_OPTION.test(l)) && tail.filter(l => OTHER_OPTION.test(l) || CURSOR_OPTION.test(l)).length >= 2 && tail.some(l => DIALOG_FOOTER.test(l))
}

/**
 * The question the screen shows, when it is a tool or computer-use permission prompt; else null.
 * `pane` is captured WITH escapes. Only the bottom of the screen counts, and only when it has a
 * dialog's shape (numbered options with a cursor, and an Enter/Esc footer): an agent merely TALKING
 * about proceeding does not, and its screen keeps the same text, so two looks alike would not tell.
 * Claude Code's own input box, when present, also means no dialog (it replaces the box). A screen
 * the shape cannot be recognised on gives null: no guess.
 */
export function terminalPrompt(pane: string | null): TerminalPrompt | null {
  if (!pane) return null
  if (inputBox(pane).state !== 'absent') return null
  const lines = pane.replace(ESC, '').split('\n')
  if (!dialogShape(lines)) return null
  const tail = lines.slice(-TAIL_LINES).join('\n')
  const p = analyzePrompt(tail)
  if (!p.blocked || (p.kind !== 'tool-permission' && p.kind !== 'computer-use-access')) return null
  if (p.kind === 'computer-use-access' && !COMPUTER_USE.test(tail)) return null
  const key = createHash('sha256').update(`${p.kind}\n${p.quote.replace(/❯/g, ' ').replace(/\s+/g, ' ')}`).digest('hex').slice(0, 16)
  return { kind: p.kind, summary: SUMMARY[p.kind], key }
}

/**
 * Does the screen POSITIVELY show that no question is open: Claude Code's own input box is on it (a
 * dialog takes its place while it waits) and the bottom has no dialog's shape? Null, an unrecognised
 * screen, or one with any dialog on it is false: never a guess that a question went away.
 */
export function noQuestionOpen(pane: string | null): boolean {
  if (!pane) return false
  if (inputBox(pane).state === 'absent') return false
  return !dialogShape(pane.replace(ESC, '').split('\n'))
}
