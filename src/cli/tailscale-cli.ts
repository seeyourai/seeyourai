// `seeyourai tailscale [status|always|after-restart|off]`: "Keep Tailscale connected" on this computer (src/keep-tailscale).

import { chooseKeep, keepTailscaleStatus, type TailscaleParts } from '../keep-tailscale/index.ts'
import { KEEP_HINT, KEEP_LABEL, KEEP_TITLE, KEEP_UNDECIDED, keepFromWords, troubleWords } from '../keep-tailscale/view.ts'
import { SEEYOURAI_HOME } from './context.ts'
import { cliOwnerTerminal, ownerCheckAt } from './owner-terminal.ts'
import type { Command } from './command.ts'

export interface TailscaleCliDeps {
  home: string
  /** Asks the owner to confirm this action. null = the owner; otherwise why not. */
  ownerCheck: (action: string) => Promise<string | null>
  say: (line: string) => void
  tailscale?: TailscaleParts
}

/** Returns the exit code. */
export async function runTailscale(args: string[], d: TailscaleCliDeps): Promise<number> {
  if (args.length === 0 || (args.length === 1 && args[0] === 'status')) {
    const s = await keepTailscaleStatus(d.home, d.tailscale)
    d.say(`${KEEP_TITLE}: ${s.setting ? KEEP_LABEL[s.setting] : 'not chosen yet'}`)
    d.say(`  ${s.setting ? KEEP_HINT[s.setting].replace('choose Off here', 'run seeyourai tailscale off') : KEEP_UNDECIDED}`)
    d.say(`Tailscale on this computer: ${!s.here ? 'not installed' : s.connected === null ? 'here, but it does not say if it is connected' : s.connected ? 'connected' : 'not connected'}`)
    d.say(`Last time it had to act: ${!s.last ? 'never' : `${new Date(s.last.at).toLocaleString()}, ${s.last.ok ? 'reconnected' : `could not reconnect: ${troubleWords(s.last.why)}`}`}`)
    return 0
  }
  const keep = keepFromWords(args)
  if (!keep) { d.say('usage: seeyourai tailscale [status|always|after-restart|off]'); return 1 }
  const refused = await d.ownerCheck(`set "${KEEP_TITLE}" to "${KEEP_LABEL[keep]}" on this computer`)
  if (refused) { d.say(refused.trimEnd()); return 1 }
  chooseKeep(d.home, keep)
  d.say(`${KEEP_TITLE}: ${KEEP_LABEL[keep]}`)
  d.say(`  ${KEEP_HINT[keep].replace('choose Off here', 'run seeyourai tailscale off')}`)
  return 0
}

export const tailscale: Command['run'] = async args => {
  const code = await runTailscale(args, {
    home: SEEYOURAI_HOME,
    ownerCheck: ownerCheckAt(SEEYOURAI_HOME, cliOwnerTerminal()),
    say: line => process.stdout.write(`${line}\n`),
  })
  if (code !== 0) process.exitCode = code
}
