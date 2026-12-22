// The first PIN, asked for by the installer on the terminal it is run in (install.sh, `seeyourai
// internal first-pin`). Only on a Locked computer with no way to sign in at all (Home asks for no sign-in); after that, a PIN is
// changed with `seeyourai auth pin`, which asks who you are first.

import { inAgentSession } from '../lib/core/agent-session.ts'
import { authPin, KEPT_SIGN_IN, type OwnerTerminal } from './auth-cli.ts'
import { accessProfile, authDir, loadAuth, nothingSetUp, pinProblem } from './auth-store.ts'

/** Should the installer ask? Only when Locked, never in an agent's session, and never once anything is set up. */
export async function needsFirstPin(home: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<boolean> {
  if (inAgentSession(env)) return false
  const state = await loadAuth(authDir(home))
  return !state.damaged && accessProfile(state) === 'locked' && nothingSetUp(state)
}

const TRIES = 3

/** `kept`: a way to sign in was set while the question was open, and nothing was changed. */
export type FirstPin = 'set' | 'skipped' | 'kept'

/** Ask for it, twice, without showing it. Return alone and Ctrl-C skip; a PIN that cannot be saved throws. */
export async function askFirstPin(home: string, t: OwnerTerminal, say: (line: string) => void): Promise<FirstPin> {
  if (!t.isTTY || !(await needsFirstPin(home, t.env ?? process.env))) return 'skipped'
  say('The dashboard asks for a PIN to sign in. Choose it now; nothing is shown as you type.')
  const ask = (q: string) => t.ask(q).catch(() => null) // Ctrl-C
  for (let i = 0; i < TRIES; i++) {
    const pin = await ask('New PIN (6 to 12 digits, or Return to skip): ')
    if (!pin) return 'skipped'
    const problem = pinProblem(pin)
    if (problem) { say(`Not that one: ${problem}.`); continue }
    const again = await ask('The same again: ')
    if (again === null) return 'skipped'
    if (pin !== again) { say('Those two were not the same.'); continue }
    const done = await authPin(pin, { seeyouraiHome: home }, { onlyFirst: true })
    if (done === KEPT_SIGN_IN) { say(done.trimEnd()); return 'kept' }
    say('PIN set.')
    return 'set'
  }
  return 'skipped'
}
