// Instances: a copy of an agent you can talk to, working on one thing beside the agent (`seeyourai instance start`). A copy
// is a job on a worker (src/workers), so it is placed, kept and ended the way every job is; what is here is the owner's side
// of it: its chat, its card, its mail address, its terminal. Every other piece uses this file only (tests/layers.test.ts).
// The service, its routes and its command are in app.ts, for the program that puts the pieces together; the dashboard's
// pure words (ages, unread, chat lines) are in view.ts.
//
//   const id = 'i-0123abcd'
//   if (INSTANCE_ID_RE.test(id)) ...        // is this a copy's id, and not an agent's name
//   instanceSession(id)                     // the tmux session its terminal is in
//   cloneTitle(instance)                    // its name in lists and chat
//   service: InstanceService                // what the daemon hands to code that starts, stops and asks copies (app.ts: instancesAt)

export type { InstanceService } from './instance-types.ts'
export { cloneTitle, INSTANCE_ID_RE, type Instance, instanceSession } from '../workers/index.ts'
