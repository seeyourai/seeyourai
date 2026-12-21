// `seeyourai portal pair|leave|status`: pair this computer with a portal (portal/commands.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../portal.ts')

const portal: Command = {
  name: 'portal',
  help: [
    '  seeyourai portal [status]                           [whole computer] paired with a portal or not, the last check-in and its result',
    '  seeyourai portal pair CODE [--yes]                   show where it goes and what is sent, ask y/N, then pair with the portal at PORTAL_URL (owner, at a terminal)',
    '  seeyourai portal leave [--local]                    ask the portal to forget this computer, then delete the key here (owner, at a terminal)',
  ],
  startsDaemon: false,
  run: (args, daemon) => code().then(m => m.portal(args, daemon)),
}

export const portalCommands: Command[] = [portal]
