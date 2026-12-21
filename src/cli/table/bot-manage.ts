// `seeyourai bot list|new|add|remove|start|stop|restart|alias`: making bots, starting and
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../bot-manage.ts')

const list: Command = {
  name: 'list',
  botVerb: true,
  help: ['  seeyourai agent list                 [whole computer] list declared agents (+ running?)'],
  run: (args, daemon) => code().then(m => m.list(args, daemon)),
}

const newBot: Command = {
  name: 'new',
  botVerb: true,
  help: [
    '  seeyourai agent new [name]           [whole computer] make an agent and start it; asks for what is left out (at a terminal)',
    '                   [--dir PATH] [--template NAME|list] [--purpose TEXT | --purpose-file PATH|-] [--yes] [--git-sync on|off] [--no-service] [--no-alias] [--no-remote-control]',
    '                   [--provider claude|antigravity|grok|codex|ollama [--model NAME] [--context N] [--ollama-url URL] [--replies tool|fallback|text] [--no-thinking]]',
    '                   [--reuse-retired-id]   take the name of an agent you removed (its leftovers come back with it)',
    '                                       exit 0 = it can be reached, 1 = nothing was made, 2 = made, but not up (and why)',
  ],
  run: (args, daemon) => code().then(m => m.newBot(args, daemon)),
}

const add: Command = {
  name: 'add',
  botVerb: true,
  help: [
    '  seeyourai agent add <name> [--repo URL] [--dir PATH] [--harness PATH] [--no-alias]',
    '                   [--provider ollama [--model NAME] [--context N] [--ollama-url URL] [--replies tool|fallback|text]]',
    "                                       declare an agent without starting it, and on Claude without channels ('new' does it all). On a local Ollama model it asks for what is left out (docs/OLLAMA.md)",
  ],
  run: (args, daemon) => code().then(m => m.add(args, daemon)),
}

const remove: Command = {
  name: 'remove',
  botVerb: true,
  help: ['  seeyourai agent remove <name> [--stop]  [whole computer] remove the declaration (and stop the agent); its folder stays'],
  run: (args, daemon) => code().then(m => m.remove(args, daemon)),
}

const start: Command = {
  name: 'start',
  botVerb: true,
  help: [
    '  seeyourai agent start <agent>|--all  [this agent\'s config] start it in the background and wait until it can be reached (exit 2 = not up, and why); --all = [whole computer] each stopped local agent in turn (exit 1 if any fails)',
  ],
  run: (args, daemon) => code().then(m => m.start(args, daemon)),
}

const wake: Command = {
  name: 'wake',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent wake <agent>         [this agent\'s config] wake an agent that is asleep (SLEEP_AFTER_MINUTES)'],
  run: (args, daemon) => code().then(m => m.wake(args, daemon)),
}

const sleepCmd: Command = {
  name: 'sleep',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent sleep [<agent>]      [this agent\'s config] put it to sleep (yourself: when this turn ends; others: the lead only); a message, mail or schedule wakes it'],
  run: (args, daemon) => code().then(m => m.sleepCmd(args, daemon)),
}

const stop: Command = {
  name: 'stop',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent stop <agent>         [this agent\'s config] stop it, and its OS service when it has one'],
  run: (args, daemon) => code().then(m => m.stop(args, daemon)),
}

const service: Command = {
  name: 'service',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent service <agent> on|off  [this agent\'s config] set whether it starts at login'],
  run: (args, daemon) => code().then(m => m.service(args, daemon)),
}

const disable: Command = {
  name: 'disable',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent disable <agent>      [this agent\'s config] stop it and keep it off: nothing starts it (not the tick, its service, a message, mail or a schedule) until `agent enable`; its settings and folder stay'],
  run: (args, daemon) => code().then(m => m.disable(args, daemon)),
}

const enable: Command = {
  name: 'enable',
  botVerb: true,
  help: ['  seeyourai agent enable <agent> [--start]  [this agent\'s config] undo `agent disable`; it is started only with --start'],
  run: (args, daemon) => code().then(m => m.enable(args, daemon)),
}

const restart: Command = {
  name: 'restart',
  botVerb: true,
  help: ['  seeyourai agent restart <agent>      [this agent\'s config] restart the agent (through its OS service when it has one); --all or daemon = [whole computer]'],
  run: (args, daemon) => code().then(m => m.restart(args, daemon)),
}

const syncCmd: Command = {
  name: 'sync',
  botVerb: true,
  help: ['  seeyourai agent sync <agent>         [this agent\'s config] save its brain to GitHub now, whatever GIT_SYNC_EVERY says'],
  run: (args, daemon) => code().then(m => m.sync(args, daemon)),
}

const alias: Command = {
  name: 'alias',
  botVerb: true,
  help: ['  seeyourai agent alias <name> [--bindir DIR]  [whole computer] make a `<name>` shortcut on PATH'],
  run: (args, daemon) => code().then(m => m.alias(args, daemon)),
}

export const botManageCommands: Command[] = [list, newBot, add, remove, start, wake, sleepCmd, stop, disable, enable, service, restart, syncCmd, alias]
