// `seeyourai people`: who the owner lets talk with which agents (lib/access/people).

import { parseArgs } from '../lib/core/args.ts'
import { ownerAtTerminal } from '../commands/auth.ts'
import { peopleAdd, peopleMe, peopleAgents, peopleList, peopleRemove, peopleRename, peopleTrust, type Said } from '../commands/people.ts'
import { die, SEEYOURAI_HOME } from './context.ts'
import { cliOwnerTerminal } from './owner-terminal.ts'
import type { Command } from './command.ts'

const people: Command = {
  name: 'people',
  help: [
    '  seeyourai people                                    [whole computer] who may talk with which agents, and from which devices',
    '  seeyourai people add NAME --agents A[,B] [--trust talk|full]   make a person who talks with those agents and nothing else (prints its id)',
    '  seeyourai people trust PERSON talk|full             full: the agents act on their requests as on yours (browser, working alone). Never opens more to their phone',
    '  seeyourai people agents PERSON [--add A,B] [--remove C]   change their agents; their devices follow at once',
    '  seeyourai people rename PERSON NAME',
    '  seeyourai people me NAME                            name yourself (the owner) to agents: messages typed after an Owner sign-in carry it',
    '  seeyourai people remove PERSON                      ends their devices, sign-ins and notification subscriptions',
    '                                                      PERSON is the id or the exact name. Changes ask for the PIN or password, at a terminal',
    '                                                      Let a device in for a person: seeyourai auth devices approve CODE --person PERSON',
  ],
  run: cmdPeople,
}

async function cmdPeople(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['agents', 'add', 'remove', 'trust'] })
  const sub = positionals[0]
  const deps = { seeyouraiHome: SEEYOURAI_HOME }
  if (sub === undefined || sub === 'list') { process.stdout.write(await peopleList(deps)); return }
  if (!['add', 'agents', 'rename', 'remove', 'me', 'trust'].includes(sub)) die(`people: unknown subcommand '${sub}' (add|agents|trust|rename|remove|me)`)
  // Every change here widens who can reach an agent: the owner, at a real terminal, with the PIN or password. Typed, never Touch ID alone.
  const why = await ownerAtTerminal(deps, cliOwnerTerminal(), null)
  if (why) { process.stderr.write(why); process.exit(1) }
  const done = (r: Said) => { process.stdout.write(r.text); if (!r.ok) process.exitCode = 1 }
  switch (sub) {
    case 'add': return done(await peopleAdd(positionals[1] ?? die('usage: seeyourai people add NAME --agents A[,B]'), values.agents, deps, values.trust))
    case 'trust': return done(await peopleTrust(positionals[1] ?? die('usage: seeyourai people trust PERSON talk|full'), positionals[2] ?? die('usage: seeyourai people trust PERSON talk|full'), deps))
    case 'agents': return done(await peopleAgents(positionals[1] ?? die('usage: seeyourai people agents PERSON [--add A,B] [--remove C]'), { add: values.add, remove: values.remove }, deps))
    case 'me': return done(await peopleMe(positionals[1] ?? die('usage: seeyourai people me NAME'), deps))
    case 'rename': return done(await peopleRename(positionals[1] ?? die('usage: seeyourai people rename PERSON NAME'), positionals[2] ?? die('usage: seeyourai people rename PERSON NAME'), deps))
    case 'remove': return done(await peopleRemove(positionals[1] ?? die('usage: seeyourai people remove PERSON'), deps))
  }
}

export const peopleCommands: Command[] = [people]
