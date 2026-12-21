// `seeyourai app|provision`: tokens for apps that talk to bots, and the bots made for an app's users.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../apps.ts')

const app: Command = {
  name: 'app',
  startsDaemon: false,
  help: [
    '  seeyourai app create NAME --bots AGENT[,AGENT…]   [whole computer] token for the loopback app talk API (printed once)',
    '  seeyourai app list | revoke NAME     [whole computer] list / revoke app tokens (see docs/app-talk-api.md)',
    "  seeyourai app add-bot|remove-bot APP AGENT   [whole computer] widen / narrow an app's agent list (token unchanged)",
  ],
  run: (args, daemon) => code().then(m => m.app(args, daemon)),
}

const provision: Command = {
  name: 'provision',
  startsDaemon: false,
  help: [
    '  seeyourai provision add --app APP --external-id UUID --template PATH [--prefix P] [--name NAME] [--about TEXT | --about-file PATH|-] [--approver-bot BOT] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run] [--no-start]',
    '                                       [whole computer] one locked-down agent per app user, in ~/.seeyourai/provisioned/ (docs/app-talk-api.md);',
    "                                       the talk journal is on for thread 'app' unless --talk-journal says otherwise (docs/talk-journal.md)",
    '  seeyourai provision update --app APP --external-id UUID [--name NAME] [--about TEXT | --about-file PATH|-] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run]',
    "                                       rewrite the display name and/or about ('' clears; next session), or the speech model (next clip),",
    "                                       or the talk journal and its guidance ('' clears)",
    '  seeyourai provision list [--app APP] [--json]   [whole computer] provisioned agents: app, external id, approver, tokens, running?',
    '  seeyourai provision remove (--bot BOT | --app APP --external-id UUID) [--json] [--dry-run]',
    '                                       [whole computer] unload + move to provisioned/.removed/ (never deletes)',
  ],
  run: (args, daemon) => code().then(m => m.provision(args, daemon)),
}

export const appCommands: Command[] = [app, provision]
