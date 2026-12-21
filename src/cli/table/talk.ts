// `seeyourai chat|message|inbox|mail|discover`: talking to bots, and the mail between them.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../talk.ts')
const mailCode = () => import('../mail-cli.ts')

const chat: Command = {
  name: 'chat',
  help: [
    "  seeyourai chat <agent> [\"text\"] [--thread ID] [--wait SECONDS] [--limit N]   [this agent's config] talk to it as in the dashboard's Talk tab and print its answer (exit 2 = none yet); without text: the last messages",
    '                                       --file PATH sends a picture or file with it',
    "  seeyourai chat <agent> --threads     [this agent's config] its conversations",
  ],
  run: (args, daemon) => code().then(m => m.chat(args, daemon)),
}

const message: Command = {
  name: 'message',
  help: ['  seeyourai message <agent>[@computer] "<body>"   [this agent\'s config] send mail to an agent [--subject S]; @computer or --host NAME delivers to a peer daemon [whole computer] [--from REGISTERED] [--conversation ID] [--port N]'],
  run: (args, daemon) => code().then(m => m.message(args, daemon)),
}

const inbox: Command = {
  name: 'inbox',
  startsDaemon: false,
  help: ['  seeyourai inbox <name> [--register] [--drain] [--json]   [this agent\'s config] read a mailbox; --register creates it (e.g. myscript), --drain marks seen'],
  run: (args, daemon) => mailCode().then(m => m.inbox(args, daemon)),
}

const mail: Command = {
  name: 'mail',
  startsDaemon: false,
  help: [
    '  seeyourai mail doctor [agent]        [whole computer] self-test real-time mail delivery per agent (probe → transcript, with real latency)',
    '  seeyourai mail setup <agent>         [this agent\'s config] give an agent the mail channel (.mcp.json in its folder + BOT_CMD in <agent>.env outside its folder), idempotent; needs a restart',
    '  seeyourai mail log [--bot NAME] [--conversation ID] [--limit N]   [whole computer] audit mail traffic',
  ],
  run: (args, daemon) => mailCode().then(m => m.mail(args, daemon)),
}

const discoverDaemons: Command = {
  name: 'discover',
  help: ['  seeyourai discover [--port N] [--all] [--json]  [whole computer] find other seeyourai computers on the tailnet, and the ones seen before that are offline'],
  run: (args, daemon) => code().then(m => m.discoverDaemons(args, daemon)),
}

export const talkCommands: Command[] = [chat, message, inbox, mail, discoverDaemons]
