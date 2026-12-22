// `seeyourai spawn-session|spawn-worktree|update|uninstall|version`: this machine and this checkout.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'
import { harnessVersion } from '../home.ts'

const code = () => import('../machine.ts')

const spawnSessionCmd: Command = {
  name: 'spawn-session',
  help: ['  seeyourai spawn-session <dir> [prompt]  [whole computer] detached remote-control session'],
  run: (args, daemon) => code().then(m => m.spawnSessionCmd(args, daemon)),
}

const spawnWorktreeCmd: Command = {
  name: 'spawn-worktree',
  help: ['  seeyourai spawn-worktree <repo> <branch> [prompt]  [whole computer] worktree + session'],
  run: (args, daemon) => code().then(m => m.spawnWorktreeCmd(args, daemon)),
}

const update: Command = {
  name: 'update',
  startsDaemon: false,
  help: [
    '  seeyourai update [--check] [--yes] [--force] [--version vYYYY.M.N | --latest | <ref>]',
    '  seeyourai update --app [--force]',
    '                                       [whole computer] update this install. The latest release is the default;',
    '                                       --version names one (v2026.12.1 or 2026.12.1; a beta such',
    '                                       as v2026.12.2-beta.1 only when named). Updates run immediately.',
    '                                       --yes is accepted for compatibility. Agents pick the',
    '                                       update up on its next restart (seeyourai agent restart <agent>).',
    '                                       --check reports the current and latest versions and whether',
    '                                       an update is available, changes nothing, and exits 0 on success.',
    '                                       A BINARY install (install.sh --binary): downloads that',
    '                                       release from GitHub, checks it against its SHA256SUMS and',
    '                                       that it runs, replaces this file in one step, and restarts',
    '                                       the dashboard service if it runs this file (put back if it',
    '                                       does not answer). An older --version is a downgrade, and',
    '                                       says so; --force reinstalls the same one. Release lookups start',
    '                                       anonymously and retry a refusal with GH_TOKEN, GITHUB_TOKEN',
    '                                       or a signed-in gh. SEEYOURAI_RELEASE_URL: a folder of one',
    "                                       release's files instead, as install.sh reads it.",
    '                                       It also fetches that release\'s Android app (checked against',
    '                                       the same SHA256SUMS) for the dashboard to offer the phone;',
    '                                       a release without one, or a failure there, changes nothing',
    '                                       else. --app: only that, for the release installed now',
    '                                       (--force: even over a newer build on offer).',
    '                                       A CHECKOUT: moves it to what its remote has (or <ref>,',
    '                                       or the release tag --version names). Refuses uncommitted or',
    '                                       unpushed work, checks the new code in a temporary checkout',
    '                                       first, then fast-forwards, restarts the dashboard service',
    '                                       (only if it runs this checkout) and rolls back if it does',
    '                                       not answer on the new commit. --check compares commits with',
    '                                       the remote without fetching. A <ref> or --latest older than what',
    '                                       is checked out is refused unless --force.',
    '                                       Exit 1 = not updated (nothing was changed), 2 = rolled back,',
    '                                       3 = rolled back but not fully (the output says whether the',
    '                                       old code was restored). The dashboard has',
    '                                       SEEYOURAI_UPDATE_HEALTH_SECONDS (default 30) to answer; a',
    '                                       slow start is rolled back, safely. Ctrl-C part way puts',
    '                                       back what has changed before it exits.',
  ],
  run: (args, daemon) => code().then(m => m.update(args, daemon)),
}

const migrate: Command = {
  name: 'migrate',
  startsDaemon: false,
  help: [
    '  seeyourai migrate [--dry-run]       [whole computer] apply the numbered migrations this install has not had yet',
    '                                       (`seeyourai update` runs this after the new version is in',
    '                                       place). Each is recorded in ~/.seeyourai/brain.json once done;',
    '                                       one that fails stops the run and is tried again next time.',
    '                                       Never deletes your data. --dry-run: say what each would do.',
    "                                       Then makes this computer's Steward if it should have one (docs/STEWARD.md).",
  ],
  run: (args, daemon) => code().then(m => m.migrate(args, daemon)),
}

const version: Command = {
  name: 'version',
  aliases: ['-v', '--version'],
  startsDaemon: false,
  help: ['  seeyourai version | --help           [whole computer]'],
  // One line: no code to load.
  run: async () => void process.stdout.write(`seeyourai ${harnessVersion()}\n`),
}

const uninstallCmd: Command = {
  name: 'uninstall',
  // It must not start the dashboard it is about to remove.
  startsDaemon: false,
  help: [
    '  seeyourai uninstall [--dry-run] [--yes] [--purge]',
    '                                       [whole computer] remove what install put down: the tick (only its own crontab',
    '                                       lines), every agent stopped one at a time and its service put away,',
    '                                       the dashboard service or background process, the command and its',
    '                                       <agent> shortcuts, the PATH line, ~/.seeyourai/runtime. Lists all of',
    '                                       it first and asks (--yes: does not ask). Keeps agent folders and',
    '                                       ~/.seeyourai (settings, declarations, secrets); --purge removes',
    '                                       ~/.seeyourai too, but never an agent folder, checkouts/, provisioned/',
    '                                       or providers/. A failed step keeps the command, to run it again.',
    '                                       --dry-run: list it, change nothing. Exit 1 = something failed or',
    '                                       could not be checked',
  ],
  run: (args, daemon) => code().then(m => m.uninstallCmd(args, daemon)),
}

export const machineCommands: Command[] = [spawnSessionCmd, spawnWorktreeCmd, update, migrate, uninstallCmd, version]
