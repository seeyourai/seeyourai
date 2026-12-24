// Typing one text into an agent's session and seeing it leave the input box. The session can swallow the Enter while it still handles
// the paste: the text then sits in the box unsent, and everything after it waits behind it.

import { boxHolds } from './inject.ts'
import type { InputBox } from './prompt-detect.ts'

export interface Typist {
  /** The input box as the screen shows it now. */
  box: () => Promise<Pick<InputBox, 'state' | 'text'> & Partial<InputBox>>
  paste: () => Promise<unknown>
  enter: () => Promise<unknown>
  sleep?: (ms: number) => Promise<void>
}

export type Typed = 'sent' | 'stuck' | 'draft' | 'absent'

const STEP_MS = 100
/** How long a paste may take to show, and an Enter to work. */
const LOOKS = 15
/** On a busy computer a paste can take seconds to show: this many looks before it counts as never shown. */
const FIRST_LOOKS = 80
const ENTERS = 3

/**
 * `sent`: it left the box (or the box never showed it, so there is nothing to check). `stuck`: it is still there. `draft` and `absent`:
 * nothing was typed, for someone's text is in the box or there is none. Hold the session's input lock around it (withInputLock).
 */
export async function typeAndSubmit(text: string, t: Typist): Promise<Typed> {
  const sleep = t.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const first = await t.box()
  if (first.state !== 'ready') return first.state
  await t.paste()
  let holds = false
  /** The box holds nothing. With other words in it, ours may be among them, or gone: that is not known here. */
  let gone = false
  const look = async (until: 'holds' | 'gone', looks = LOOKS): Promise<void> => {
    for (let i = 0; i < looks; i++) {
      const b = await t.box()
      holds = boxHolds(b, text)
      gone = b.state !== 'draft'
      if (until === 'holds' ? holds : gone) return
      await sleep(STEP_MS)
    }
  }
  await look('holds', FIRST_LOOKS)
  let seen = holds
  for (let n = 0; n < ENTERS; n++) {
    // A question can open at any moment and would take the Enter as its answer. A box with other words in it is a person's.
    const now = await t.box()
    if (now.state === 'absent' || (now.state === 'draft' && !boxHolds(now, text))) return 'stuck'
    if (seen && now.state === 'ready') return 'sent'
    await t.enter()
    // Never seen in the box: a slow paste may still land after the Enter that was meant for it.
    if (!seen) {
      await look('holds')
      if (gone) return 'sent'
      seen = true
      continue
    }
    await look('gone')
    if (gone) return 'sent'
  }
  return 'stuck'
}
