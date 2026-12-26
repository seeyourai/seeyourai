// A worker command's state in words for the owner: the card on the Computers page and the CLI.
// No imports, so the dashboard page can use it too.

/** How long a command may wait for its worker, or run there, before it fails. */
export const COMMAND_TIMEOUT_MS = 10 * 60 * 1000

/** A failed command's error, in words for the owner (the card and the CLI). `reason`: what the worker said went wrong, when it did. */
export function commandErrorWords(error: string | undefined, worker: string, reason?: string): string {
  switch (error) {
    case 'worker_not_connected': return `${worker} did not connect within ${COMMAND_TIMEOUT_MS / 60_000} minutes, so this was not run. Check it on that computer: seeyourai worker status`
    case 'command_timed_out': return `${worker} took the command but did not report back within ${COMMAND_TIMEOUT_MS / 60_000} minutes`
    case 'worker_revoked': return `${worker} is no longer an enrolled worker`
    case 'authorization_failed': return `${worker} could not confirm this command with this computer`
    case 'worker_paused': return `${worker} is paused (its self-check failed); it takes only resume, info and inspect`
    case 'invalid_info': return `${worker} sent back information this computer could not read`
    case 'busy, a job is running': return `${worker} is busy: a job is running. Try again when it finishes`
    case 'downgrade_refused': return `${worker} refused: that release is older than the one it runs`
    case 'foreign_release_source': return `${worker} refused: it updates only from the official releases, and this computer got its version elsewhere`
    case 'command_cancelled': return `withdrawn before ${worker} took it`
    case 'claude_account_unknown': return `${worker} does not have that Claude account any more, or its folder is missing`
    case 'claude_account_signed_out': return `that Claude account is not signed in on ${worker}: sign it in there first`
    case 'tailscale_missing': return `Tailscale is not on ${worker} any more`
    case 'claude_account_changed': return `the Claude accounts of ${worker} have changed: look at them again, then set the order`
    case 'claude_account_name': return `that name cannot be used on ${worker}: it takes up to 24 letters, digits, spaces, dashes or underscores, and no name twice`
    case 'claude_account_full': return `${worker} holds as many Claude accounts as a computer can`
    case 'claude_login_ended': return `this sign-in on ${worker} is over, or a newer one was started: start again`
    case 'terminal_off': return `the terminal is turned off on ${worker}. Turn it on there, at that computer: seeyourai worker terminal on`
    case 'terminal_untrusted': return `${worker} opens a terminal only while this computer marks it trusted. Mark it trusted, or allow it there: seeyourai worker terminal on`
    case 'terminal_busy': return `a terminal is already open on ${worker}: end it first`
    case 'terminal_failed': return `the terminal could not be started on ${worker}. Its log says why: seeyourai worker inspect ${worker}`
    case 'steward_off': return `Talking to this Steward from here is turned off on ${worker}. It is turned on there: Agent settings, Steward.`
    case 'steward_untrusted': return `${worker} is not marked trusted on this computer, so its Steward's terminal cannot be opened from here.`
    case 'steward_none': return `${worker} has no Steward yet. Write to it in the chat: your first message makes and starts it.`
    case 'steward_stopped': return `The Steward on ${worker} is stopped. Start it on that computer's page, then open this again.`
    case 'steward_no_terminal': return `The Steward on ${worker} runs on the Claude Agent SDK, which has no terminal. Use the chat.`
    case 'command_failed': return `the command failed on ${worker}${reason ? `: ${reason}` : ''}`
    default: return error ?? `the command failed on ${worker}`
  }
}

/** What the Update / Restart button says while the owner waits: the worker is not there yet, or it is working on it. */
export function commandWaitWords(kind: string, status: string, connected: boolean | undefined, worker: string): string {
  if (status === 'queued' && connected === false) return `Waiting for ${worker} to connect…`
  return kind === 'update' ? 'Updating…' : kind === 'restart' ? 'Restarting…' : kind === 'resume' ? 'Resuming…' : kind === 'inspect' ? 'Inspecting…' : kind === 'claude-account' || kind === 'claude-accounts' ? 'Switching…' : kind === 'keep-tailscale' ? 'Changing…' : 'Working…'
}
