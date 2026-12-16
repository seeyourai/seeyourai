// `seeyourai worker sandbox install|uninstall` (docs/WORKERS.md#linux-ubuntus-user-namespace-restriction).
// It prints the exact root script, and runs it with `sudo sh` only when the owner is at a terminal (so the password prompt can be
// answered). Without a terminal it only prints the script and the command to run. It never runs sudo on its own.

import { userInfo } from 'node:os'
import { detectJobSandbox, installScript, SANDBOX_SCOPE_TEXT, INSTALL_COMMAND, SANDBOX_PROFILE, sandboxStateLine, uninstallScript, UNINSTALL_COMMAND, type SandboxState } from '../lib/jobs/job-sandbox-apparmor.ts'

export interface SandboxCliDeps {
  write: (s: string) => void
  platform?: NodeJS.Platform
  /** Both stdin and stdout are a terminal. */
  isTTY: boolean
  /** The worker account (default: this process's user). */
  user?: () => string
  isRoot?: () => boolean
  detect?: () => Promise<SandboxState>
  /** The other accounts in the worker account's primary group (by name), for the shared-group warning. */
  sharedGroup?: (user: string) => Promise<{ group: string; others: string[] }>
  /** Run the script as root: `sudo sh -s` (or `sh -s` when already root) with the script on stdin. Resolves with the exit code. */
  runScript?: (script: string, asRoot: boolean) => Promise<number>
}

async function runWithSudo(script: string, asRoot: boolean): Promise<number> {
  const p = Bun.spawn(asRoot ? ['sh', '-s'] : ['sudo', 'sh', '-s'], { stdin: new TextEncoder().encode(script), stdout: 'inherit', stderr: 'inherit' })
  return await p.exited
}

/** Who else is in the worker account's primary group: its listed members, and accounts whose primary group it is. Needs no root. */
async function realSharedGroup(user: string): Promise<{ group: string; others: string[] }> {
  const out = async (cmd: string[]): Promise<string> => {
    try { const p = Bun.spawn(cmd, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' }); const t = await new Response(p.stdout).text(); await p.exited; return t.trim() } catch { return '' }
  }
  const gid = await out(['id', '-g', user])
  if (!/^\d+$/.test(gid)) return { group: '', others: [] }
  const grp = (await out(['getent', 'group', gid])).split(':')
  const names = new Set((grp[3] ?? '').split(',').map(s => s.trim()).filter(Boolean))
  for (const line of (await out(['getent', 'passwd'])).split('\n')) {
    const f = line.split(':')
    if (f[3] === gid && f[0]) names.add(f[0])
  }
  names.delete(user)
  return { group: grp[0] ?? '', others: [...names] }
}

/** Is the exception installed (a profile file is there)? For the notes on `worker leave`. */
export const sandboxInstalled = (exists: (p: string) => boolean): boolean => exists(SANDBOX_PROFILE)

export const SANDBOX_USAGE = `usage: seeyourai worker sandbox install [--allow-shared-group] | uninstall\n`

export async function runSandboxCli(args: string[], d: SandboxCliDeps): Promise<number> {
  const verb = args[0]
  const allowShared = args.includes('--allow-shared-group')
  const extra = args.slice(1).filter(a => a !== '--allow-shared-group')
  if ((verb !== 'install' && verb !== 'uninstall') || extra.length > 0 || (verb === 'uninstall' && allowShared)) { d.write(SANDBOX_USAGE); return 1 }
  if ((d.platform ?? process.platform) !== 'linux') { d.write("This is for Linux workers only (Claude Code's Bash sandbox under Ubuntu's AppArmor). Nothing to do here.\n"); return 0 }
  const asRoot = (d.isRoot ?? (() => process.getuid?.() === 0))()
  let script: string
  let cmd: string
  if (verb === 'install') {
    // As root (for instance under `sudo seeyourai ...`) the account would be root: detection would say "not needed" and the group would be root's.
    if (asRoot) { d.write("seeyourai: run this as the worker account, without sudo. It asks for your password itself.\n"); return 1 }
    const state = await (d.detect ?? (async () => (await detectJobSandbox()).state))()
    if (state === 'not-needed') { d.write("Not needed here: Claude Code's sandbox already works with the system's bwrap.\n"); return 0 }
    if (state === 'ok') { d.write(`${sandboxStateLine('ok')!.text}\nAlready installed and working. Nothing to do.\n`); return 0 }
    if (state === 'unsupported') { d.write(`seeyourai: ${sandboxStateLine('unsupported')!.text}\n`); return 1 }
    const user = (d.user ?? (() => userInfo().username))()
    try { script = installScript(user) } catch (e) { d.write(`seeyourai: ${e instanceof Error ? e.message : String(e)}\n`); return 1 }
    // The copy is runnable by the account's primary group: when others share it, they get the exception too.
    const shared = await (d.sharedGroup ?? realSharedGroup)(user).catch(() => ({ group: '', others: [] as string[] }))
    if (shared.others.length > 0 && !allowShared) {
      const n = shared.others.length
      d.write(`seeyourai: the ${user} account's primary group${shared.group ? ` (${shared.group})` : ''} has ${n} other account${n === 1 ? '' : 's'}. They could run the copy too, and get the same exception. Nothing was installed.\nGive the worker its own account and group, or run \`${INSTALL_COMMAND} --allow-shared-group\` if you accept that.\n`)
      return 1
    }
    cmd = INSTALL_COMMAND
    d.write(`Installing seeyourai's exception for the ${user} account on this computer. ${SANDBOX_SCOPE_TEXT(user)}\nThis is the whole script, run as root:\n\n`)
  } else {
    script = uninstallScript()
    cmd = UNINSTALL_COMMAND
    d.write('Removing the exception. This is the whole script, run as root:\n\n')
  }
  d.write(script.endsWith('\n') ? `${script}\n` : `${script}\n\n`)
  if (!d.isTTY) {
    d.write(`No terminal to ask for your password on, so nothing was run. Run \`${cmd}\` at a terminal on this computer, or save the script above and run it as root.\n`)
    return 1
  }
  const code = await (d.runScript ?? runWithSudo)(script, asRoot)
  if (code !== 0) { d.write(`seeyourai: the script exited with ${code}\n`); return 1 }
  return 0
}
