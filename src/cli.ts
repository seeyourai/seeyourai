#!/usr/bin/env bun
// seeyourai: the installed CLI. A shortcut named after a bot (see `alias`) runs
// `seeyourai bot run <that-bot>`. This file is the table of commands, the help put together
// from their definitions, and the dispatcher. What each command is (its words, help, checks) is in cli/table/ and
// the modules' commands.ts, light on purpose; what it does is loaded only when it runs (tests/cli-load.test.ts).

import { brandSync } from './lib/core/brand.ts'
import { usageOf } from './lib/core/args.ts'
import { BROKEN_PIPE_EXIT, endsQuietly, quietBrokenPipe } from './lib/core/broken-pipe.ts'
import { helpPath, routeCommand } from './lib/core/command-route.ts'
import { BOTS_DIR, DAEMON_PORT, die, SEEYOURAI_HOME, SELF_RUN, type DaemonStart } from './cli/home.ts'
import type { Command } from './cli/command.ts'
import { setupCommands } from './cli/table/setup.ts'
import { botManageCommands } from './cli/table/bot-manage.ts'
import { botSessionCommands } from './cli/table/bot-session.ts'
import { botConfigCommands } from './cli/table/bot-config.ts'
import { fleetCommands } from './cli/table/fleet.ts'
import { talkCommands } from './cli/table/talk.ts'
import { heartbeatCommands, scheduleCommands } from './schedules/commands.ts'
import { journalCommands } from './cli/table/journal-cli.ts'
import { tickCommands } from './cli/table/tick-cli.ts'
import { skillsCommands } from './cli/table/skills-cli.ts'
import { boardCommands, boardsCommands } from './board/commands.ts'
import { dashboardCommands } from './cli/table/dashboard.ts'
import { authCommands } from './cli/table/auth.ts'
import { peopleCommands } from './cli/table/people.ts'
import { appCommands } from './cli/table/apps.ts'
import { buzzCommands } from './buzz/commands.ts'
import { planCommands } from './plan/commands.ts'
import { machineCommands } from './cli/table/machine.ts'
import { ownResponsibilityCommands } from './cli/table/own-responsibility-cli.ts'
import { tailscaleCommands } from './cli/table/tailscale-cli.ts'
import { pictureCommands } from './cli/table/picture-cli.ts'
import { workerCommands } from './cli/table/workers.ts'
import { memoryInboxCommands } from './cli/table/memory-inbox.ts'
import { creditAiCommands } from './cli/table/credit-ai.ts'
import { dreamCommands } from './cli/table/dream.ts'
import { browserCommands } from './browser/commands.ts'
import { backupCommands } from './cli/table/backup-cli.ts'
import { indexCommands } from './cli/table/index-cli.ts'
import { runtimeCommands } from './cli/table/runtime-cli.ts'
import { internalCommands } from './cli/table/internal.ts'
import { maintainerCommands } from './cli/table/maintainer-cli.ts'
import { portalCommands } from './cli/table/portal.ts'

const help: Command = {
  name: 'help',
  aliases: ['-h', '--help'],
  startsDaemon: false,
  run: async args => (args[0] === 'all' ? void process.stdout.write(usageText()) : usage(helpPath(args, BOT_VERBS))),
}

/** Every command, by group. */
export const COMMANDS: readonly Command[] = [
  ...setupCommands,
  ...botManageCommands,
  ...botSessionCommands,
  ...botConfigCommands,
  ...fleetCommands,
  ...talkCommands,
  ...scheduleCommands,
  ...journalCommands,
  ...tickCommands,
  ...boardCommands,
  ...heartbeatCommands,
  ...skillsCommands,
  ...boardsCommands,
  ...dashboardCommands,
  ...authCommands,
  ...peopleCommands,
  ...appCommands,
  ...buzzCommands,
  ...planCommands,
  ...machineCommands,
  ...ownResponsibilityCommands,
  ...tailscaleCommands,
  ...pictureCommands,
  ...workerCommands,
  ...memoryInboxCommands,
  ...creditAiCommands,
  ...dreamCommands,
  ...browserCommands,
  ...backupCommands,
  ...indexCommands,
  ...runtimeCommands,
  ...internalCommands,
  ...maintainerCommands,
  ...portalCommands,
  help,
]

const BY_WORD = new Map(COMMANDS.flatMap(c => [c.name, ...(c.aliases ?? [])].map(w => [w, c] as const)))

/** The command a word runs. */
export const commandFor = (word: string): Command | undefined => BY_WORD.get(word)

/** The help's sections in the order they are read, each with its commands in order. */
export const HELP_SECTIONS: readonly (readonly [title: string, commands: readonly string[]])[] = [
  ['Getting started', ['setup', 'doctor', 'delivery', 'speech']],
  ['Agents: seeyourai agent <verb>', ['list', 'new', 'add', 'remove', 'start', 'wake', 'sleep', 'stop', 'disable', 'enable', 'service', 'restart', 'sync', 'run', 'launch', 'attach', 'peek', 'answer', 'interrupt', 'logs', 'status', 'brain-check', 'info', 'config', 'rename', 'rename-id', 'lead', 'provider', 'permissions', 'billing', 'access', 'alias']],
  ['The lead agent: seeyourai fleet <verb>', ['fleet']],
  ['Talking to agents', ['chat', 'message', 'picture']],
  ['Schedules and journal', ['schedule', 'schedules', 'heartbeat', 'journal', 'dream']],
  ['The board: seeyourai board <verb>', ['board', 'boards']],
  ['Skills library: seeyourai skills <verb>', ['skills']],
  ['Claude Code notes: seeyourai memory-inbox <verb>', ['memory-inbox']],
  ['Mail', ['mail', 'inbox', 'discover']],
  ['Dashboard and daemon', ['dashboard', 'daemon', 'tls', 'browser', 'portal']],
  ['Sign-in and operator', ['auth', 'admin', 'people']],
  ['Apps', ['app', 'provision', 'buzz']],
  ['Worker computers and jobs', ['worker', 'job', 'brain', 'learn', 'queue', 'tier', 'instance']],
  ['Usage and plan', ['usage', 'limits']],
  ['This machine', ['spawn-session', 'spawn-worktree', 'backup', 'index', 'runtime', 'tailscale', 'responsibility', 'signing', 'credit-ai', 'tick', 'background', 'update', 'migrate', 'uninstall', 'version']],
]

/** What the short help (`seeyourai --help`) lists: the first things a newcomer runs. The rest is in `--help all`. */
export const SHORT_HELP: readonly string[] = ['setup', 'doctor', 'list', 'new', 'start', 'stop', 'restart', 'attach', 'logs', 'status', 'config', 'chat', 'dashboard', 'daemon']

const listed = HELP_SECTIONS.flatMap(([, names]) => names.map(n => commandFor(n)!))

/** The verbs of the `bot` noun, in the order help lists them. Each is also a flat command. */
export const BOT_VERBS: readonly string[] = listed.filter(c => c.botVerb).map(c => c.name)

/** The help's first line: unchanged for the built-in pack; another pack's name leads, with the command it runs on. */
const headLine = (): string => {
  const b = brandSync()
  return b.id === 'seeyourai' ? 'seeyourai' : `${b.name} (seeyourai)`
}

const HEAD = `${headLine()} — manage and drive agents on this machine

Usage: seeyourai <noun> <verb> [args]   or   seeyourai <command> [args]
       seeyourai <noun> --help, seeyourai <noun> <verb> --help: the part about that

`

/** The help's sections, with only the commands `keep` says. */
const sectionsText = (keep: (name: string) => boolean): string =>
  HELP_SECTIONS.map(([title, names]) => [title, names.filter(keep)] as const)
    .filter(([, names]) => names.length)
    .map(([title, names]) => [title, ...names.flatMap(n => commandFor(n)!.help!)].join('\n') + '\n')
    .join('\n')

const FOOT = `Agents are declared in ${BOTS_DIR}/<name>.env (non-git config home).
`

/** All of it: `seeyourai --help all`. */
const usageText = (): string =>
  HEAD + sectionsText(() => true) + `
${FOOT}The older spellings still work: \`seeyourai bot <verb>\` and \`seeyourai restart <agent>\` are \`seeyourai agent restart <agent>\`.
`

/** What `seeyourai` and `seeyourai --help` print: the first commands, and where the rest is. */
const shortText = (): string => {
  const hidden = HELP_SECTIONS.filter(([, names]) => !names.some(n => SHORT_HELP.includes(n))).map(([title]) => title.replace(/:.*/, '').toLowerCase())
  return HEAD + sectionsText(n => SHORT_HELP.includes(n)) + `
Every command, with ${hidden.join(', ')}: seeyourai --help all
${FOOT}`
}

/** The short help, or one command's part when there is such a command (`path`: e.g. ['bot', 'restart']); a verb help does not list falls back to its noun's part. */
function usage(path: readonly string[] = []): void {
  process.stdout.write(usageOf(usageText(), path) || usageOf(usageText(), path.slice(0, 1)) || shortText())
}

/** Does the CLI have `seeyourai <noun> [verb]`? Conservative: a verb is refused only when the noun's help lists plain-word verbs and this is not one. */
export function cliKnows(noun: string, verb: string | null): boolean {
  if (noun === 'agent' || noun === 'bot') return verb === null || BOT_VERBS.includes(verb)
  const cmd = commandFor(noun)
  if (!cmd) return false
  if (verb === null) return true
  const lines = (cmd.help ?? []).map(l => l.trim().split(/\s+/)).filter(w => w[0] === 'seeyourai' && (w[1] === cmd.name || cmd.aliases?.includes(w[1]!)))
  if (!lines.some(w => /^[a-z][a-z-]*$/.test(w[2] ?? ''))) return true
  return (cmd.help ?? []).some(l => l.split(/[^a-z-]+/).includes(verb))
}

/** Does running `verb args` first start the dashboard service when it is down? An unknown verb does not: it is a typo, not a command. */
export function healsDaemon(verb: string, args: readonly string[]): boolean {
  const cmd = commandFor(verb)
  if (!cmd) return false
  const starts = cmd.startsDaemon ?? true
  return typeof starts === 'function' ? starts(args) : starts
}

/**
 * Does `verb args` decide first whether this home is a new install (Locked)? Every command does: many start the dashboard or write in the home
 * by themselves (`background`, `setup`, `worker join`), and one that is forgotten leaves a new install open. Not `internal`, which the
 * dashboard and the agents run often (`internal daemon` decides it itself), and not `uninstall`.
 */
export function settlesProfile(verb: string, args: readonly string[]): boolean {
  const name = commandFor(verb)?.name
  return !!name && (!['internal', 'uninstall'].includes(name) || healsDaemon(verb, args))
}

/** Says what went wrong, and for an unknown flag where the command's help is. */
function fail(err: unknown, path: readonly string[]): never {
  if (endsQuietly(err)) process.exit(BROKEN_PIPE_EXIT)
  const msg = err instanceof Error ? err.message : String(err)
  process.stderr.write(`seeyourai: ${msg}\n`)
  if (msg.startsWith('unknown arg') && usageOf(usageText(), path)) process.stderr.write(`See:  seeyourai ${path.join(' ')} --help\n`)
  process.exit(1)
}

/** Runs one command line (`argv` without the program). src/binary.ts calls it in a compiled binary. */
export async function main(argv: string[]): Promise<void> {
  // Started by a test: refuse to bind the real dashboard's port (lib/core/test-port-guard).
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') (await import('./lib/core/test-port-guard.ts')).armTestPortGuard()
  if (!argv.length) {
    usage()
    process.exit(1)
  }
  // `seeyourai bot restart x` and `seeyourai restart x` are one command from here on.
  const route = routeCommand(argv, BOT_VERBS)
  if (route.kind === 'help') {
    usage(route.path)
    process.exit(route.asked ? 0 : 1)
  }
  if (route.kind === 'unknown') die(`unknown ${route.noun} command '${route.verb}' (${BOT_VERBS.join('/')}); see: seeyourai ${route.noun} --help`)
  const { verb, args, path } = route
  try {
    if (args[0] === '--help' || args[0] === '-h') return usage(path)
    const cmd = commandFor(verb)

    // Any real invocation re-heals a crashed or uninstalled daemon. Never under the test
    // sandbox: it would start the real one.
    let daemon: DaemonStart
    // A new install is Locked: settle that before this command or the dashboard it starts writes
    // anything that would make the home look used (access/access-profile).
    if (process.env.SEEYOURAI_TEST_SANDBOX !== '1' && settlesProfile(verb, args)) {
      const { resetNote, settleAccessProfile } = await import('./access/app.ts')
      const settled = await settleAccessProfile(SEEYOURAI_HOME, 'locked').catch(() => null)
      if (settled?.kept) process.stderr.write(resetNote(settled.profile) + '\n')
    }
    if (process.env.SEEYOURAI_TEST_SANDBOX !== '1' && healsDaemon(verb, args)) {
      const { ensureDaemonRunning } = await import('./service/app.ts')
      daemon = await ensureDaemonRunning({ port: DAEMON_PORT, selfRun: SELF_RUN, home: SEEYOURAI_HOME })
      if ((daemon === 'started' || daemon === 'spawned-detached') && !cmd?.unattended) {
        process.stderr.write(`started the dashboard: http://localhost:${DAEMON_PORT}\n`)
      }
    }

    if (!cmd) die(`unknown command '${verb}' (setup/agent/chat/schedules/mail/dashboard/daemon/auth/app/update/version); see --help`)
    // Every command that touches a board (a clone's card, a job's card) finds the agent's board in its space, as the daemon does.
    const { boardSpaces } = await import('./board/index.ts')
    boardSpaces.useHome(SEEYOURAI_HOME)
    await cmd.run(args, daemon)
  } catch (err) {
    fail(err, path)
  }
}

/** main, with whatever escapes it reported the way any failure is. */
export const run = (argv: string[]): Promise<void> => {
  quietBrokenPipe(argv)
  return main(argv).catch(err => fail(err, []))
}

// Only when run; tests import the table.
if (import.meta.main) void run(process.argv.slice(2))
