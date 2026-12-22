// The screens Claude Code shows before it has been set up on a computer (theme, security notes, sign-in). They are the
// owner's to answer: nothing here presses a key.

import { parseMenu } from '../lib/bot/menu.ts'
import { lookAt } from './look.ts'

const LOGIN_SCREEN = /Select login method|Paste code here if prompted|Claude account with subscription/
const THEME = /^\s*(Choose the text style that looks best with your terminal|Let's get started\.)\s*$/m
const NOTES = /^\s*Security notes:\s*$/m
/** What a conversation draws: its marks, or a turn. */
const TALK = /^\s*[⏺●⎿]/m

/** Claude Code's first-run screens: they stand alone, and end in the theme's menu or in "Press Enter". Not text that quotes them. */
export function firstRunScreen(plain: string): 'theme' | 'notes' | null {
  if (TALK.test(plain) || lookAt(plain).turn() || asksForTool(plain)) return null
  const menu = parseMenu(plain)
  if (menu && THEME.test(plain) && menu.rows.some(r => /^(\d+\.\s+)?(Dark|Light) mode$/.test(r))) return 'theme'
  if (!menu && NOTES.test(plain) && /^\s*Press Enter to continue\W*$/.test(plain.split('\n').filter(l => l.trim()).at(-1) ?? '')) return 'notes'
  return null
}

/** A question about one action of a bot at work. */
export const asksForTool = (plain: string): boolean => {
  const p = lookAt(plain).dialog
  return p.blocked && (p.kind === 'tool-permission' || p.kind === 'computer-use-access')
}

/** The sign-in menu. Only for a screen with no input box: a bot may write these words. */
export const signInScreen = (plain: string): boolean => LOGIN_SCREEN.test(plain)

/** Is a Claude Code that has only just started waiting for its first-time setup? */
export const notSetUpScreen = (plain: string): boolean => lookAt(plain).box.state === 'absent' && (firstRunScreen(plain) !== null || signInScreen(plain))
