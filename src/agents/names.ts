// The usernames of this computer's agents, read from their declarations: what a mention or a mail address resolves to, and
// what a name that was given up says. Its own door because the access and mail layers (and the Steward) ask it, and they sit
// below ./index.ts.
//
//   resolveBot(home, 'helper')?.name             the agent's ID, or null
//   pastUsernameHint(home, 'oldname')            "now called ..." for a mail to a name given up
//   usernameError(home, bot, 'newname')          why a username cannot be taken, or ''

export { agentIdNow, agentStillHere, type BotNames, pastUsernameHint, readBotNames, readPastUsernames, resolveBot, usernameError } from './username.ts'
