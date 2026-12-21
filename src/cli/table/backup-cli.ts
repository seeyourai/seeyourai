// `seeyourai backup create|verify|restore`: one archive of this install to take with you.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../backup-cli.ts')

const backup: Command = {
  name: 'backup',
  startsDaemon: false,
  help: [
    '  seeyourai backup create [--out DIR] [--verify]       [whole computer] one .tar.gz of this install (settings, sign-in, agent config and data, schedules, mail); contains SECRETS',
    '  seeyourai backup verify <archive>                    re-read it: every hash in its manifest, each database opens',
    '  seeyourai backup restore <archive> --target <dir>    unpack into a NEW empty folder (never the live home); starts and stops nothing',
  ],
  run: (args, daemon) => code().then(m => m.backup(args, daemon)),
}

export const backupCommands: Command[] = [backup]
