// `seeyourai portal pair|leave|status`: pair this computer with a portal (portal/commands.ts).

import { parseArgs } from '../lib/core/args.ts'
import { askOnce, atTerminal } from './prompt.ts'
import { ownerAtTerminal } from '../access/app.ts'
import { defaultDashboardUrl, portalLeave, portalPair, portalStatus, type Said } from '../portal/app.ts'
import { DAEMON_PORT, die, SEEYOURAI_HOME } from './context.ts'
import { cliOwnerTerminal } from './owner-terminal.ts'
import type { Command } from './command.ts'

/** What `portal` does (its words and help: ./table/portal.ts). */
export const portal: Command['run'] = cmdPortal

async function cmdPortal(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['local', 'yes'] })
  const sub = positionals[0] ?? 'status'
  const deps = { seeyouraiHome: SEEYOURAI_HOME, dashboardUrl: defaultDashboardUrl(SEEYOURAI_HOME, DAEMON_PORT) }
  const ownerCheck = () => ownerAtTerminal({ seeyouraiHome: SEEYOURAI_HOME }, cliOwnerTerminal(), null)
  const done = (r: Said) => { (r.ok ? process.stdout : process.stderr).write(r.text); if (!r.ok) process.exitCode = 1 }
  switch (sub) {
    case 'status': return done(await portalStatus(deps))
    case 'pair': return done(await portalPair(positionals[1] ?? die('usage: seeyourai portal pair CODE'), { ...deps, ownerCheck, yes: bools.yes === true, interactive: atTerminal(), ask: askOnce }))
    case 'leave': return done(await portalLeave({ ...deps, ownerCheck, localOnly: bools.local === true }))
    default: die(`portal: unknown subcommand '${sub}' (status|pair|leave)`)
  }
}
