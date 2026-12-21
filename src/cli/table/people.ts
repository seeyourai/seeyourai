// `seeyourai people`: who the owner lets talk with which agents (access/people).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../people.ts')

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
  run: (args, daemon) => code().then(m => m.people(args, daemon)),
}

export const peopleCommands: Command[] = [people]
