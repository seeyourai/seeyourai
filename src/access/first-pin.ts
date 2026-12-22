// The first PIN, asked for by the installer on the terminal it is run in (install.sh, `seeyourai
// internal first-pin`). Only while there is no way to sign in at all; after that, a PIN is
// changed with `seeyourai auth pin`, which asks who you are first.

import { inAgentSession } from '../lib/core/agent-session.ts'
import { authPin, type OwnerTerminal } from './auth-cli.ts'
import { authDir, loadAuth, nothingSetUp, pinProblem } from './auth-store.ts'

/** Should the installer ask? Never in an agent's session, and never once anything is set up. */
export async function needsFirstPin(home: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<boolean> {
  if (inAgentSession(env)) return false
  const state = await loadAuth(authDir(home))
  return !state.damaged && nothingSetUp(state)
}

const TRIES = 3

/** Ask for it, twice, without showing it. True when it was set; Return alone skips. */
export async function askFirstPin(home: string, t: OwnerTerminal, say: (line: string) => void): Promise<boolean> {
  if (!t.isTTY || !(await needsFirstPin(home, t.env ?? process.env))) return false
  say('The dashboard asks for a PIN to sign in. Choose it now; nothing is shown as you type.')
  for (let i = 0; i < TRIES; i++) {
    const pin = await t.ask('New PIN (6 to 12 digits, or Return to skip): ')
    if (!pin) return false
    const problem = pinProblem(pin)
    if (problem) { say(`Not that one: ${problem}.`); continue }
    if (pin !== (await t.ask('The same again: '))) { say('Those two were not the same.'); continue }
    await authPin(pin, { seeyouraiHome: home })
    say('PIN set.')
    return true
  }
  return false
}
