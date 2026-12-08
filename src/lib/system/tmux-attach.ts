// The command a person types, at a terminal on the machine a bot runs on, to look at the bot's own
// tmux session. Built on the server from what tmux itself would use, so a page never guesses it.

import { join } from 'node:path'

/** One argument for a POSIX shell: left bare when it holds only safe characters, else single-quoted. */
export function shellQuote(s: string): string {
  if (s !== '' && /^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s
  return `'${s.replaceAll("'", `'\\''`)}'`
}

export interface AttachEnv {
  /** TMUX_TMPDIR when set: tmux then keeps its socket in `<it>/tmux-<uid>/default`, not under /tmp. */
  tmuxTmpdir?: string
  uid?: number
}

/**
 * `tmux attach -t =<session>` (exact name), pointed at the daemon's tmux socket by `-S` when the
 * daemon runs with its own TMUX_TMPDIR; on the default socket tmux finds it with no flag.
 */
export function attachCommand(session: string, env: AttachEnv = { tmuxTmpdir: process.env.TMUX_TMPDIR, uid: process.getuid?.() }): string {
  const parts = ['tmux']
  if (env.tmuxTmpdir && env.uid !== undefined) parts.push('-S', shellQuote(join(env.tmuxTmpdir, `tmux-${env.uid}`, 'default')))
  parts.push('attach', '-t', shellQuote(`=${session}`))
  return parts.join(' ')
}
