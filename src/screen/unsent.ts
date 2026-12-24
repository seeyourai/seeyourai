// A prompt of ours that stayed in the input box: on a busy computer the session can swallow every Enter that was meant for it. Left
// there it reads as someone's draft, and everything after it waits. So it is remembered, and a later tick presses Enter again, but only
// while the box holds exactly that text.

import { sleep as wait } from '../lib/core/proc.ts'
import { boxHolds } from './inject.ts'
import { lookAt } from './look.ts'
import type { InputBox } from './prompt-detect.ts'
import { turnOpenNow } from './turn.ts'
import { typeAndSubmit, type Typed, type Typist } from './type-and-submit.ts'
import { forgetUnsent, readUnsent, type TypedBy, type Unsent, writeUnsent } from './unsent-record.ts'

export type { TypedBy } from './unsent-record.ts'

/** How long Enter is tried again before the owner hears of it. */
export const UNSENT_ALERT_MS = 10 * 60_000
const ENTERS = 3
/** Looks after an Enter, `LOOK_MS` apart: a busy screen can take seconds to change. */
const LOOKS = 30
const LOOK_MS = 100

const bare = (box: Pick<InputBox, 'text'>): string => box.text.replace(/\s+/g, '')

const isMarker = (bareText: string): boolean => bareText.startsWith('[Pastedtext#')
/** A paste marker with as many lines as ours, but ours was never seen (a question opened right after the paste): most likely ours, not surely. */
const maybeOurs = (box: InputBox, u: Unsent): boolean => u.shown === undefined && isMarker(bare(box)) && boxHolds(box, u.text)

/** Does the box hold what we typed, and look as it did then? On a screen of another size a tall one shows more or less of its end. */
function untouched(box: InputBox, u: Unsent): boolean {
  if (!boxHolds(box, u.text)) return false
  const now = bare(box)
  if (u.shown === undefined) return !isMarker(now)
  return now.endsWith(u.shown) || u.shown.endsWith(now)
}

/** typeAndSubmit, and what stays in the box is remembered. The caller holds the input. */
export async function typeRemembered(dir: string, text: string, by: TypedBy, t: Typist): Promise<Typed> {
  const at = Date.now()
  let shown: string | undefined
  const box = async () => {
    const b = await t.box()
    if (boxHolds(b, text)) shown = bare(b)
    return b
  }
  const r = await typeAndSubmit(text, { ...t, box })
  if (r === 'stuck') writeUnsent(dir, { ...by, text, at, ...(shown ? { shown } : {}) })
  return r
}

/**
 * `sent`: it has left the box and the session took it. `left`: the box is empty, and no transcript shows it. `changed`: the box holds
 * something else, which is a person's. `restarted`: it went with its session. All four forget it. `waits`: not now (a question, a turn,
 * no screen). `stuck`: Enter still does not work; `tell`: say so to the owner, once.
 */
export type SendAgain = TypedBy & { result: 'sent' | 'left' | 'changed' | 'restarted' | 'waits' | 'stuck'; tell?: boolean }

export interface SendAgainDeps {
  /** The screen, captured with escapes; null when it cannot be read or someone scrolls it. */
  screen: () => Promise<string | null>
  enter: () => Promise<unknown>
  /** Does a transcript show that the session took `text` since then? */
  taken: (text: string, since: number) => boolean
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

/** Presses Enter again on what stayed in the box. Null: nothing did. The caller holds the input. */
export async function sendAgain(dir: string, d: SendAgainDeps): Promise<SendAgain | null> {
  const u = readUnsent(dir)
  if (!u) return null
  const by: TypedBy = { what: u.what, ...(u.schedule ? { schedule: u.schedule } : {}) }
  const over = (result: 'sent' | 'left' | 'changed' | 'restarted'): SendAgain => {
    forgetUnsent(dir)
    return { ...by, result }
  }
  if (u.restarted) return over(d.taken(u.text, u.at) ? 'sent' : 'restarted')
  const ours = (box: InputBox) => untouched(box, u)
  let pressed = false
  let other = 0
  for (let n = 0; ; n++) {
    // A question can open at any moment and would take the Enter as its answer: look right before every one.
    const pane = await d.screen()
    const now = lookAt(pane)
    const box = now.box
    // No box: a question is open, also one that came after an Enter that was swallowed. The text may still be behind it.
    if (pane === null || box.state === 'absent') return pressed && d.taken(u.text, u.at) ? over('sent') : { ...by, result: 'waits' }
    if (maybeOurs(box, u)) break
    if (!ours(box)) {
      if ((pressed && box.state === 'ready') || d.taken(u.text, u.at)) return over('sent')
      // Forgotten once is forgotten for good, and a screen can be caught half drawn: only what a second look shows too.
      if (other++ === 0) {
        await (d.sleep ?? wait)(LOOKS * LOOK_MS)
        n--
        continue
      }
      return over(box.state === 'ready' ? 'left' : 'changed')
    }
    if (!now.state.idle || turnOpenNow(dir)) return { ...by, result: 'waits' }
    // Not `now.blocked`: it goes by words anywhere on the screen, also in the agent's last answer. The box is there, so no question took its place.
    if (n === ENTERS) break
    await d.enter()
    pressed = true
    for (let i = 0; i < LOOKS && ours(lookAt(await d.screen()).box); i++) await (d.sleep ?? wait)(LOOK_MS)
  }
  const tell = !u.told && (d.now ?? Date.now)() - u.at >= UNSENT_ALERT_MS
  if (tell) writeUnsent(dir, { ...u, told: true })
  return { ...by, result: 'stuck', ...(tell ? { tell } : {}) }
}
