// Typing one text into an agent's session and seeing it leave the input box. The session can swallow the Enter while it still handles
// the paste: the text then sits in the box unsent, and everything after it waits behind it.

import type { InputBox } from './prompt-detect.ts'

export interface Typist {
  /** The input box as the screen shows it now. */
  box: () => Promise<Pick<InputBox, 'state' | 'text'>>
  paste: () => Promise<unknown>
  enter: () => Promise<unknown>
  sleep?: (ms: number) => Promise<void>
}

const STEP_MS = 100
/** How long a paste may take to show, and an Enter to work. */
const LOOKS = 15
const ENTERS = 3

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim()

/** Is what the box holds this text? Claude Code draws a long paste as `[Pasted text #1 +20 lines]`. */
export function isOurText(boxText: string, text: string): boolean {
  const shown = oneLine(boxText)
  return !!shown && (/^\[Pasted text #\d+( \+\d+ lines)?\]$/.test(shown) || oneLine(text).startsWith(shown.slice(0, 40)))
}

/**
 * `sent`: it left the box (or the box never showed it, so there is nothing to check). `stuck`: it is still there. `draft` and `absent`:
 * nothing was typed, for someone's text is in the box or there is none. Hold the session's input lock around it (withInputLock).
 */
export async function typeAndSubmit(text: string, t: Typist): Promise<'sent' | 'stuck' | 'draft' | 'absent'> {
  const sleep = t.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const first = await t.box()
  if (first.state !== 'ready') return first.state
  await t.paste()
  let holds = false
  const look = async (until: boolean): Promise<void> => {
    for (let i = 0; i < LOOKS; i++) {
      const b = await t.box()
      holds = b.state === 'draft' && isOurText(b.text, text)
      if (holds === until) return
      await sleep(STEP_MS)
    }
  }
  await look(true)
  let seen = holds
  for (let n = 0; n < ENTERS; n++) {
    // A question can open at any moment and would take the Enter as its answer. A box with other words in it is a person's.
    const now = await t.box()
    if (now.state === 'absent' || (now.state === 'draft' && !isOurText(now.text, text))) return 'stuck'
    if (seen && now.state === 'ready') return 'sent'
    await t.enter()
    // Never seen in the box: a slow paste may still land after the Enter that was meant for it.
    if (!seen) {
      await look(true)
      if (!holds) return 'sent'
      seen = true
      continue
    }
    await look(false)
    if (!holds) return 'sent'
  }
  return 'stuck'
}
