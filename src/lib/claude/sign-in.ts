// How to sign in to Claude: the one instruction every surface gives. doctor, setup, the New
// bot page, a bot that says it is not logged in, the login alert and `limits` all say this.
// The dashboard's "Log in with Claude" button (/setup, commands/claude-login.ts) runs this
// same command for you. Pure, so the dashboard's pages show the same words.

/** Claude Code's own sign-in (Claude Code 2.1: `claude auth login`). */
export const SIGN_IN_COMMAND = 'claude auth login'

/** Where the dashboard does it. */
export const SIGN_IN_PAGE = '/setup?on=claude'

/** As a fix: what to do, and the command. `then` = what to do after it. */
export function signInFix(then?: string): { text: string; command: string } {
  const text = 'Sign in to Claude: run this in a terminal on this machine, or use Log in with Claude on the dashboard\'s setup page.'
  return { text: then ? `${text} ${then}` : text, command: SIGN_IN_COMMAND }
}

/** On one line, for a message or an alert. */
export const SIGN_IN_LINE = `run ${SIGN_IN_COMMAND} in a terminal on this machine, or use Log in with Claude on the dashboard's setup page`

/** What Claude Code says when it has no good sign-in: on its screen, in a reply, or as it exits. */
export const SAYS_NOT_SIGNED_IN = /\b(Not logged in|Login expired|Invalid API key|OAuth token (has been )?revoked|Please run \/login)\b/i
