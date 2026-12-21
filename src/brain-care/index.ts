// Brain care: what keeps an agent's brain good while it works. The brain itself (the files and their rules) is src/brain; this is what
// runs on it: dreaming at night, rules the owner teaches, the queue of proposed changes, Claude Code's own notes, and the checks.
//
//   learningFeed(home, bot)                 what the agent learned and how its memory changed, newest first
//   learningEvents(home, bot)               the same, as lines for the Activity feed
//   LEARN_RE.test(text)                     is this chat message `/learn ...`?
//   learnFromChat(home, bot, text)          propose (or undo) that rule; returns what to answer
//   isBrainChangePath(path)                 is this address the change queue's?
//
// ./inbox.ts is its other door: Claude Code's own notes, kept out of the brain (an agent's launch needs only that).
// Commands, routes and nightly runs are in ./app.ts.

export { isBrainChangePath } from './change-path.ts'
export type { BrainChangeOpts } from './changes-routes.ts'
export { LEARN_RE, learnFromChat } from './learn-chat.ts'
export { learningEvents, learningFeed } from './learning-feed.ts'
