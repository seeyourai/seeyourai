// `seeyourai internal …`: what the harness runs itself, not people.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'
import { hostStartsDaemon } from './maintainer-cli.ts'

const code = () => import('../internal.ts')

/** The Steward's own tools: `internal steward`, or the older `internal host`. */
const isSteward = (word: string | undefined): boolean => word === 'steward' || word === 'host'

/** `internal <command> --help`: asked about, so nothing runs. `internal steward` has its own help. */
export const asksHelp = (args: readonly string[]): boolean => !isSteward(args[0]) && (args[1] === '--help' || args[1] === '-h')

const internal: Command = {
  name: 'internal',
  startsDaemon: args => asksHelp(args) ? false : isSteward(args[0]) ? hostStartsDaemon(args.slice(1)) : !['app-guard', 'daemon', 'journal', 'note-picks', 'inject', 'ready-to-restart', 'reply-fallback', 'agy-hook', 'grok-hook', 'codex-hook', 'codex-notify', 'sdk-runner', 'channel', 'asset', 'daemon-unit', 'schedule-check', 'worker-maintenance', 'job-tools', 'brain-mcp', 'job-call', 'clone-reply', 'job-sdk', 'sign-for-mac', 'job-browser-probe', 'look-pages', 'exec-disclaimed', 'buzz-bridge', 'exposure', 'first-pin'].includes(args[0] ?? ''),
  unattended: true,
  run: (args, daemon) => code().then(m => m.internal(args, daemon)),
}

export const internalCommands: Command[] = [internal]
