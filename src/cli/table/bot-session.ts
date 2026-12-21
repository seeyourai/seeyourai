// `seeyourai bot run|launch|attach|peek|answer|logs`: a bot's session and its terminal.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../bot-session.ts')

const runBot: Command = {
  name: 'run',
  botVerb: true,
  help: ['  seeyourai agent run <agent>          [this agent\'s config] attach/start the agent (clone if needed)'],
  run: (args, daemon) => code().then(m => m.runBot(args, daemon)),
}

const launch: Command = {
  name: 'launch',
  botVerb: true,
  unattended: true,
  help: ['  seeyourai agent launch <agent>       [this agent\'s config] service entry point (used by launchd/systemd)'],
  run: (args, daemon) => code().then(m => m.launch(args, daemon)),
}

const attach: Command = {
  name: 'attach',
  aliases: ['tmux'],
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent attach [agent]       [this agent's config] attach to an agent's live pane (no arg: list agents); detach with Ctrl-b d"],
  run: (args, daemon) => code().then(m => m.attach(args, daemon)),
}

const peek: Command = {
  name: 'peek',
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent peek <agent|clone-id> [--answer N]  [this agent's config] print a snapshot of an agent's (or a clone's) terminal; if it's blocked on a prompt, show it (and optionally answer)"],
  run: (args, daemon) => code().then(m => m.peek(args, daemon)),
}

const answer: Command = {
  name: 'answer',
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent answer <agent> <choice>  [this agent's config] answer an agent's blocked prompt (a number, or \"enter\" for the default)"],
  run: (args, daemon) => code().then(m => m.answer(args, daemon)),
}

const logs: Command = {
  name: 'logs',
  botVerb: true,
  help: ["  seeyourai agent logs <agent>         [this agent's folder] tail the agent's harness log"],
  run: (args, daemon) => code().then(m => m.logs(args, daemon)),
}

const interrupt: Command = {
  name: 'interrupt',
  botVerb: true,
  help: ["  seeyourai agent interrupt <agent|clone-id>  stop its current turn right now (Esc), only while it is working"],
  run: (args, daemon) => code().then(m => m.interrupt(args, daemon)),
}

export const botSessionCommands: Command[] = [runBot, launch, attach, peek, answer, logs, interrupt]
