// `seeyourai setup`, `doctor` and `speech`: getting this machine ready for bots.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../setup.ts')

const setup: Command = {
  name: 'setup',
  startsDaemon: false,
  help: [
    '  seeyourai setup                      [whole computer] set up this machine: sign in to Claude or get a model from Ollama, then make a first agent',
    '                                       (nobody at the terminal: says what is missing, exit 1). The same in the dashboard: /setup',
  ],
  run: (args, daemon) => code().then(m => m.setup(args, daemon)),
}

const doctor: Command = {
  name: 'doctor',
  startsDaemon: false,
  help: ['  seeyourai doctor [--json]            [whole computer] is this machine ready for agents? a fix for each thing that is not (exit 1)'],
  run: (args, daemon) => code().then(m => m.doctor(args, daemon)),
}

const speech: Command = {
  name: 'speech',
  startsDaemon: false,
  help: [
    '  seeyourai speech                     [whole computer] can this machine turn speech into text (for Talk)? what is missing (exit 1)',
    '  seeyourai speech setup [--yes]       [whole computer] install what is missing, after saying what and how big, and try it (exit 1 = it does not work, and why)',
  ],
  run: (args, daemon) => code().then(m => m.speech(args, daemon)),
}

const delivery: Command = {
  name: 'delivery',
  startsDaemon: false,
  help: [
    '  seeyourai delivery                   [whole computer] does Claude Code let messages reach agents here (channels)? and what all agents on this computer do about it',
    '  seeyourai delivery check             [whole computer] ask Claude Code now, with no agent (takes a few seconds, uses no model)',
    '  seeyourai delivery auto|channels|typed  [whole computer] how ALL agents here get messages, unless one sets BOT_DELIVERY itself (auto: channels, typed where they are off)',
  ],
  run: (args, daemon) => code().then(m => m.delivery(args, daemon)),
}

export const setupCommands: Command[] = [setup, doctor, speech, delivery]
