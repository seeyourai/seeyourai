// `seeyourai fleet`: model, effort and restart for the bots on this computer (commands/fleet-change.ts).
// The lead bot with full scope runs it to change other bots: each change becomes a request the owner
// approves on their dashboard (or here, at their own terminal). A bot changing only itself goes ahead, as
// `bot config` always let it. --yes skips the owner's own "Apply?" question, never the approval a bot needs.

import { parseArgs } from '../lib/core/args.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import {
  answerRequest, applyChange, askerOf, decideChange, describeChange, FleetError, listRequests,
  type FleetAction, type FleetRequest, type Restarter,
} from '../commands/fleet-change.ts'
import { BOTS_DIR, DAEMON_PORT, die, say, SEEYOURAI_HOME } from './context.ts'
import { askOnce, atTerminal } from './prompt.ts'
import { restartOneBot } from './bot-manage.ts'
import type { Command } from './command.ts'

const USAGE = [
  'usage: seeyourai fleet set-model <model> [--bots a,b] [--restart] [--yes]',
  '       seeyourai fleet set-effort <low|medium|high|xhigh|max> [--bots a,b] [--restart] [--yes]',
  '       seeyourai fleet restart <agent>[,<agent>...] | --all [--yes]',
  '       seeyourai fleet requests                 the changes waiting for your OK',
  '       seeyourai fleet approve <id> | decline <id>   (you, at your own terminal)',
].join('\n')

const fleet: Command = {
  name: 'fleet',
  help: [
    '  seeyourai fleet set-model <model> | set-effort <level> [--bots a,b] [--restart]',
    '  seeyourai fleet restart <agent>[,<agent>...] | --all',
    '                                       [whole computer] change the agents on this computer; from the lead agent (full scope);',
    '                                       rewrites <agent>.env outside each folder (applies on next restart unless --restart); each change waits for your OK on the dashboard',
    '  seeyourai fleet requests | approve <id> | decline <id>',
    '                                       [whole computer] the changes waiting for your OK',
  ],
  startsDaemon: false,
  run: cmdFleet,
}

/** The CLI restarts a bot at once (the dashboard waits for it to be idle). */
const restartNow: Restarter = async bot => {
  await restartOneBot(bot)
  return 'restarted'
}

const deps = () => ({ seeyouraiHome: SEEYOURAI_HOME, botsDir: BOTS_DIR, restart: restartNow })

const line = (r: FleetRequest) => `${r.id}  ${r.askedBy} asks to ${describeChange(r)} for ${r.bots.join(', ')}  (${r.createdAt.slice(0, 16).replace('T', ' ')} UTC)`

function report(r: FleetRequest): void {
  say([`Done: ${describeChange(r)}.`, ...(r.results ?? []).map(x => `  ${x.bot}: ${x.did}`)])
  if (r.action !== 'restart' && !r.restart && r.results?.some(x => !x.skipped && x.did.includes('→'))) {
    say(['It applies when each agent next restarts: seeyourai fleet restart <agent> (or add --restart).'])
  }
}

async function cmdFleet(args: string[]): Promise<void> {
  const verb = args[0] ?? die(USAGE)
  let p
  try { p = parseArgs(args.slice(1), { valueFlags: ['bots'], boolFlags: ['yes', 'restart', 'all'] }) } catch (e) { die(`${e instanceof Error ? e.message : String(e)}\n${USAGE}`) }
  const { positionals, values, bools } = p
  try {
    if (verb === 'requests') {
      const pending = listRequests(SEEYOURAI_HOME, 'pending')
      return say(pending.length ? pending.map(line) : ['Nothing is waiting for your OK.'])
    }
    if (verb === 'approve' || verb === 'decline') {
      const id = positionals[0] ?? die(USAGE)
      const refused = cliOwnerRefusal(process.env, atTerminal(), 'answer a fleet change')
      if (refused) die(refused)
      if (verb === 'approve' && !bools.yes) {
        const r = listRequests(SEEYOURAI_HOME, 'pending').find(x => x.id === id) ?? die(`no pending request ${id} (seeyourai fleet requests)`)
        const typed = await askOnce(`${line(r)}\nApprove it? [y/N] `).catch(() => '')
        if (!/^y(es)?$/i.test(typed.trim())) die('Not changed.')
      }
      const r = await answerRequest(id, verb === 'approve', deps())
      return r.status === 'declined' ? say([`Declined: ${describeChange(r)} for ${r.bots.join(', ')}.`]) : report(r)
    }
    const action = (['set-model', 'set-effort', 'restart'] as const).find(a => a === verb) ?? die(USAGE)
    const decided = await decideChange(changeInput(action, positionals, values, bools), deps())
    if (decided.kind === 'ask') {
      const r = decided.request
      return say([
        `Asked the owner to ${describeChange(r)} for ${r.bots.join(', ')}. Nothing changes until they approve it.`,
        `They see it on their dashboard (Home, and the lead agent's page): http://localhost:${DAEMON_PORT}/`,
        `or at their own terminal: seeyourai fleet approve ${r.id}`,
      ])
    }
    if (decided.by === 'owner' && !bools.yes) {
      const typed = await askOnce(`${describeChange(decided.request)} for ${decided.request.bots.join(', ')}? [y/N] `).catch(() => '')
      if (!/^y(es)?$/i.test(typed.trim())) die('Not changed.')
    }
    report(await applyChange(decided.request, decided.by, deps()))
  } catch (e) {
    die(e instanceof FleetError || e instanceof Error ? e.message : String(e))
  }
}

function changeInput(action: FleetAction, positionals: string[], values: Record<string, string>, bools: Record<string, boolean>) {
  const asker = askerOf(process.env, atTerminal())
  const list = (s: string | undefined) => (s ?? '').split(',').map(x => x.trim()).filter(Boolean)
  if (action === 'restart') {
    const bots = [...positionals.flatMap(list), ...list(values.bots)]
    if (!bots.length && !bools.all) die('name the agents to restart, or --all\n' + USAGE)
    if (bots.length && bools.all) die(USAGE)
    return { asker, action, bots }
  }
  if (positionals.length !== 1) die(USAGE)
  return { asker, action, value: positionals[0], bots: list(values.bots), restart: !!bools.restart }
}

export const fleetCommands: Command[] = [fleet]
