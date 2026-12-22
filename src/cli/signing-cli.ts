// `seeyourai signing [status|on|off]`: this Mac's own code identity for the seeyourai binary
// (lib/system/macos-signing.ts). Nothing here prints the key or its password.

import { join } from 'node:path'
import { compiledBinary } from '../lib/core/assets.ts'
import { identityState, signingOn, signState, writeSigningChoice, type SignDeps } from '../lib/system/macos-signing.ts'
import { signInstalled } from '../update/index.ts'
import { SEEYOURAI_HOME } from './context.ts'
import { cliOwnerTerminal, ownerCheckAt } from './owner-terminal.ts'
import type { Command } from './command.ts'

export interface SigningDeps {
  home: string
  platform: string
  /** The installed binary; null = this seeyourai is not one. */
  self: string | null
  /** Asks the owner to confirm this action. null = the owner; otherwise why not. */
  ownerCheck: (action: string) => Promise<string | null>
  sign?: SignDeps
  say: (line: string) => void
}

/** Returns the exit code. */
export async function runSigning(args: string[], d: SigningDeps): Promise<number> {
  const sub = args[0] ?? 'status'
  const no = (why: string) => { d.say(why.trimEnd()); return 1 }
  if (!['on', 'off', 'status'].includes(sub) || args.length > 1) return no('usage: seeyourai signing [status|on|off]')
  if (d.platform !== 'darwin') return no('this only applies on macOS')
  const dir = join(d.home, 'signing')
  if (sub === 'status') {
    const id = identityState(dir)
    d.say(`signing on this Mac: ${signingOn(d.home) ? 'on' : 'off'}`)
    d.say(`identity: ${id === 'whole' ? `in ${dir}` : id === 'partial' ? `incomplete, in ${dir}` : 'none'}`)
    if (d.self) {
      const st = await signState(d.self, d.sign?.exec)
      d.say(`installed seeyourai: ${st.state === 'local' ? "signed with this Mac's identity" : st.state === 'other' ? "not signed with this Mac's identity" : 'signature could not be read'}`)
    }
    return 0
  }
  const refused = await d.ownerCheck(sub === 'on' ? 'sign seeyourai on this Mac, so macOS keeps its privacy answers across updates' : "stop signing seeyourai's updates on this Mac")
  if (refused) return no(refused)
  if (sub === 'off') {
    writeSigningChoice(d.home, false)
    d.say('signing is off: updates are no longer signed with this Mac\'s identity.')
    d.say(`The installed seeyourai stays signed until the next update; after that macOS asks about privacy again, and again after each update. The identity is kept in ${dir}: a program running as you that reads it can still sign itself as seeyourai. To end that, delete the folder.`)
    return 0
  }
  if (!d.self) return no('this seeyourai is not an installed binary: there is nothing to sign')
  try {
    await signInstalled({ self: d.self, home: d.home, ...(d.sign ? { deps: d.sign } : {}) })
  } catch (e) {
    return no(`not turned on: ${e instanceof Error ? e.message : String(e)}`)
  }
  writeSigningChoice(d.home, true)
  d.say("signing is on: the installed seeyourai is signed with this Mac's identity, and so is each update.")
  d.say('Restart the dashboard now: seeyourai daemon restart')
  d.say('macOS may ask one last time about privacy (another drive, Documents, the network). Allow it then; updates keep the answer.')
  return 0
}

/** What `signing` does (its words and help: ./table/own-responsibility-cli.ts). */
export const signing: Command['run'] = async args => {
  const code = await runSigning(args, {
    home: SEEYOURAI_HOME,
    platform: process.platform,
    self: compiledBinary(),
    ownerCheck: ownerCheckAt(SEEYOURAI_HOME, cliOwnerTerminal()),
    say: line => process.stdout.write(`${line}\n`),
  })
  if (code !== 0) process.exitCode = code
}
