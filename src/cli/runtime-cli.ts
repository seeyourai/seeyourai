// `seeyourai runtime prune [--yes]`: list, then (on confirmation) remove, old builds in <home>/runtime/.

import { parseArgs } from '../lib/core/args.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import { planOldBuilds, removeOldBuilds } from '../commands/runtime-prune-run.ts'
import { sizeWords } from '../lib/system/runtime-prune.ts'
import { askOnce } from './prompt.ts'
import { die, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const runtime: Command = {
  name: 'runtime',
  startsDaemon: false,
  help: ['  seeyourai runtime prune [--yes]    [owner] show the old builds in the runtime folder (count, size); remove them once you confirm. Keeps the current build, the 3 newest, and any a running process or an agent link uses'],
  run: async args => {
    const [verb, ...rest] = args
    if (verb !== 'prune') die('usage: seeyourai runtime prune [--yes]')
    const { bools } = parseArgs(rest, { boolFlags: ['yes'] })
    const refusal = cliOwnerRefusal(process.env, process.stdin.isTTY === true, 'remove old builds')
    if (refusal) die(refusal)
    const plan = await planOldBuilds(SEEYOURAI_HOME)
    for (const k of plan.keep) process.stdout.write(`keep    ${k.build}  (${k.why})\n`)
    for (const r of plan.remove) process.stdout.write(`remove  ${r.build}  (${sizeWords(r.bytes)})\n`)
    if (!plan.remove.length) return void process.stdout.write('No old builds to remove.\n')
    process.stdout.write(`Remove ${plan.remove.length} old build${plan.remove.length === 1 ? '' : 's'} (${sizeWords(plan.removeBytes)})?\n`)
    if (!bools.yes && !/^y/i.test(await askOnce('Remove them? [y/N] '))) return void process.stdout.write('Nothing removed.\n')
    const r = await removeOldBuilds(SEEYOURAI_HOME)
    process.stdout.write(`Removed ${r.removed.length} (${sizeWords(r.bytes)}).\n`)
  },
}

export const runtimeCommands: Command[] = [runtime]
