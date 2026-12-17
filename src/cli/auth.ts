// `seeyourai auth|admin`: signing in to the dashboard, and who gets the operator's alerts.

import { parseArgs } from '../lib/core/args.ts'
import { publicDashboardUrl } from '../lib/access/tls-cert.ts'
import { adminEnroll, adminShow } from '../commands/admin.ts'
import { authBrowser, authDeviceDecide, authDeviceRevoke, authDevices, authEnroll, authHosts, authHttpsOnly, authLogoutAll, authOwner, authPin, authProfile, authRecovery, authRemoteSignIn, authRemove, authRequire, authSetPassword, authShortSignIn, authStatus, authTerminal, ownerAtTerminal } from '../commands/auth.ts'
import { daemonTlsServing } from '../lib/access/daemon-proof.ts'
import { DEFAULT_DEVICE_SCOPE, isSessionScope, SCOPE_LABELS } from '../lib/access/scope-policy.ts'
import { authDir, loadAuth } from '../lib/access/auth-store.ts'
import { findPerson } from '../lib/access/people.ts'
import { createDeviceRequestStore } from '../lib/access/device-requests.ts'
import { BOTS_DIR, DAEMON_PORT, die, SEEYOURAI_HOME } from './context.ts'
import { askHidden } from './prompt.ts'
import { cliOwnerTerminal } from './owner-terminal.ts'
import type { Command } from './command.ts'

const auth: Command = {
  name: 'auth',
  help: [
    '  seeyourai auth [status|pin [--off]|require on|off|watch|enroll|password|recovery|remove NAME|logout-all]  [whole computer]',
    '  seeyourai auth hosts [add NAME [--chat] | remove NAME]   other computers that may mail (with --chat: also chat with) the agents here when sign-in is required',
    '  seeyourai auth devices [approve CODE [--scope owner|full|no-terminal|chat | --person PERSON] | deny CODE | revoke ID]   device-approval requests + signed-in sessions; decide one, or sign one out',
    '  seeyourai auth owner [grant ID | revoke ID | revoke --all]   who is Owner; make a device Owner (30 days, https only); sign Owner devices out at once',
    "  seeyourai auth browser   a one-time link (2 minutes) to sign in this Mac's own browser and add a Touch ID passkey for localhost",
    '  seeyourai auth short-signin [add IP [LABEL] | remove IP | init]   devices whose sign-ins last 2 hours',
    '  seeyourai auth profile [locked|home]   Locked: every browser signs in, this one too (the default for a new install)',
    '  seeyourai auth terminal [on|off]       the dashboard\'s Terminal tab (a shell as you)',
    '  seeyourai auth remote-signin [pin,password|none]   allow PIN/password sign-in from other devices (off by default)',
    '  seeyourai auth https-only [on|off]   require HTTPS for other devices (on by default for new installs)',
    '                                       Every change asks for the PIN or password, at a terminal: never from a script or an agent',
    '                                       PIN / passkey / password login for the dashboard',
  ],
  run: cmdAuth,
}

// Dashboard login: passkeys first, password fallback. `enroll` bootstraps: with no
// credential yet, a shell on this computer is the only voucher.
/**
 * What the system sheet says for this command, or null = no Touch ID, only the PIN, password or
 * recovery code. Touch ID is for approving or removing a device and nothing else: anything that
 * sets or changes a secret, or loosens who can get in, needs a secret typed.
 */
export async function touchIdActionFor(sub: string, positionals: string[], scope: string | undefined, deps: { seeyouraiHome: string }, person?: string): Promise<string | null> {
  if (sub === 'browser') return "set up sign-in for this Mac's browser"
  if (sub === 'owner') {
    const verb = positionals[1]
    const target = (positionals[2] ?? '').slice(0, 40)
    if (verb === 'revoke') return target === '' || target === '--all' ? 'sign out every Owner device' : `sign out the Owner device (session ${target})`
    if (verb === 'grant') return `make the device (session ${target}) Owner for 30 days`
    return null
  }
  if (sub !== 'devices') return null
  const verb = positionals[1]
  const target = (positionals[2] ?? '').slice(0, 40)
  if (verb === 'revoke') return `sign a device out (session ${target})`
  if (verb !== 'approve' && verb !== 'deny') return null
  const asked = target.trim().toUpperCase()
  const r = (await createDeviceRequestStore(authDir(deps.seeyouraiHome)).list(Date.now()).catch(() => [])).filter(x => x.id === target || x.code.toUpperCase() === asked)
  if (r.length !== 1) return null
  const calling = `code ${r[0]!.code} calling itself "${(r[0]!.name || r[0]!.device).slice(0, 60)}" (its own name for itself)`
  // For a person: their name and agents come before the name the device chose, so that name cannot pose as the person.
  if (verb === 'approve' && person !== undefined) {
    const state = await loadAuth(authDir(deps.seeyouraiHome))
    const p = findPerson(state, person)
    if (!p || 'ambiguous' in p) return null
    return `let in, for ${p.name} (only ${p.agents.map(a => a.name).join(', ') || 'no agents'}), the device with ${calling}`
  }
  // The scope comes before the name the device chose, so that name cannot pose as the scope.
  return verb === 'deny' ? `deny the device with ${calling}` : `let in, with ${SCOPE_LABELS[isSessionScope(scope) ? scope : DEFAULT_DEVICE_SCOPE]}, the device with ${calling}`
}

async function cmdAuth(args: string[]): Promise<void> {
  const { positionals, bools, values } = parseArgs(args, { boolFlags: ['clear', 'off', 'chat', 'all'], valueFlags: ['scope', 'person'] })
  const sub = positionals[0] ?? 'status'
  // Where to finish enrolling (passkeys need the HTTPS name); null = cannot register one here.
  const tlsPort = Number(process.env.SEEYOURAI_TLS_PORT) || 4301
  const deps = {
    seeyouraiHome: SEEYOURAI_HOME,
    dashboardUrl: await publicDashboardUrl(DAEMON_PORT, tlsPort).catch(() => null),
    tlsServing: () => daemonTlsServing(DAEMON_PORT, SEEYOURAI_HOME),
    port: DAEMON_PORT,
  }
  // Anything that changes who gets in: the owner, at a real terminal, with the PIN or password.
  const changes = ['enroll', 'recovery', 'require', 'pin', 'password', 'hosts', 'devices', 'owner', 'browser', 'short-signin', 'remove', 'profile', 'terminal', 'remote-signin', 'https-only'].includes(sub) && !(
    (sub === 'hosts' && positionals.length === 1)
    || (sub === 'devices' && positionals.length === 1)
    || (sub === 'owner' && positionals.length === 1)
    || (sub === 'short-signin' && positionals.length === 1)
    || ((sub === 'profile' || sub === 'terminal' || sub === 'remote-signin' || sub === 'https-only') && positionals.length === 1))
  if (changes) {
    const why = await ownerAtTerminal(deps, cliOwnerTerminal(), await touchIdActionFor(sub, positionals, values.scope, deps, values.person), { sheetAlways: sub === 'browser' })
    if (why) { process.stderr.write(why); process.exit(1) }
  }
  switch (sub) {
    case 'status': process.stdout.write(await authStatus(deps)); return
    case 'profile': {
      const v = positionals[1]
      if (v !== undefined && v !== 'locked' && v !== 'home') die('usage: seeyourai auth profile [locked|home]')
      process.stdout.write(await authProfile(v ?? null, deps))
      return
    }
    case 'terminal': {
      const v = positionals[1]
      if (v !== undefined && v !== 'on' && v !== 'off') die('usage: seeyourai auth terminal [on|off]')
      process.stdout.write(await authTerminal(v === undefined ? null : v === 'on', deps))
      return
    }
    case 'remote-signin': {
      const r = await authRemoteSignIn(positionals[1] ?? null, deps)
      process.stdout.write(r.text)
      if (!r.ok) process.exitCode = 1
      return
    }
    case 'https-only': {
      const v = positionals[1]
      if (v !== undefined && v !== 'on' && v !== 'off') die('usage: seeyourai auth https-only [on|off]')
      const r = await authHttpsOnly(v === undefined ? null : v === 'on', deps)
      process.stdout.write(r.text)
      if (!r.ok) process.exitCode = 1
      return
    }
    case 'browser': process.stdout.write(await authBrowser(deps)); return
    case 'enroll': process.stdout.write(await authEnroll(deps)); return
    case 'recovery': process.stdout.write(await authRecovery(deps)); return
    case 'logout-all': process.stdout.write(await authLogoutAll(deps)); return
    case 'require': {
      const v = positionals[1]
      if (v !== 'on' && v !== 'off' && v !== 'watch') die('usage: seeyourai auth require <on|off|watch>')
      process.stdout.write(await authRequire(v, deps))
      return
    }
    case 'pin': {
      if (bools.off) { process.stdout.write(await authPin(null, deps)); return }
      if (positionals[1]) die('usage: seeyourai auth pin [--off]   (the PIN is asked for, not given here)')
      const pin = await askHidden('New PIN (6 or more digits): ')
      if (pin !== (await askHidden('The same again: '))) die('those two were not the same; nothing changed')
      process.stdout.write(await authPin(pin, deps))
      return
    }
    case 'hosts': process.stdout.write(await authHosts([...positionals.slice(1), ...(bools.chat ? ['--chat'] : [])], deps)); return
    case 'password': {
      // Read from stdin: a password in argv lands in shell history and `ps`.
      const clear = bools.clear || positionals[1] === 'clear'
      if (clear) { process.stdout.write(await authSetPassword(null, deps)); return }
      process.stdout.write('New dashboard password (12+ characters, shown as you type; press Enter, then Ctrl-D): ')
      const line = await new Promise<string>(resolve => {
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', d => { buf += d })
        process.stdin.on('end', () => resolve(buf))
      })
      process.stdout.write('\n')
      process.stdout.write(await authSetPassword(line.trim(), deps))
      return
    }
    case 'devices': {
      if (positionals[1] === 'revoke') {
        const id = positionals[2] ?? die('usage: seeyourai auth devices revoke <id>')
        process.stdout.write(await authDeviceRevoke(id, deps))
        return
      }
      if (positionals[1] === 'approve' || positionals[1] === 'deny') {
        const what = positionals[2] ?? die(`usage: seeyourai auth devices ${positionals[1]} <code>`)
        const rawScope = values.scope
        if (rawScope !== undefined && !isSessionScope(rawScope)) die("usage: --scope must be 'owner', 'full', 'no-terminal', or 'chat'")
        if (values.person !== undefined && (rawScope !== undefined || positionals[1] !== 'approve')) die('usage: --person goes with approve, and not with --scope: a person\'s device has no level of its own')
        const r = await authDeviceDecide(what, positionals[1] === 'approve' ? 'approved' : 'denied', deps, rawScope, values.person)
        process.stdout.write(r.text)
        if (!r.ok) process.exitCode = 1
        return
      }
      if (positionals[1]) die('usage: seeyourai auth devices [approve <code> | deny <code> | revoke <id>]')
      process.stdout.write(await authDevices(deps))
      return
    }
    case 'owner': {
      const r = await authOwner(positionals.slice(1).concat(bools.all ? ['--all'] : []), deps)
      process.stdout.write(r.text)
      if (!r.ok) process.exitCode = 1
      return
    }
    case 'short-signin': process.stdout.write(await authShortSignIn(positionals.slice(1), deps)); return
    case 'remove': {
      const name = positionals[1] ?? die('usage: seeyourai auth remove <name>')
      process.stdout.write(await authRemove(name, deps))
      return
    }
  }
  die(`auth: unknown subcommand '${sub}' (status|pin|require|hosts|enroll|password|recovery|remove|logout-all|devices|owner|short-signin|profile|terminal|remote-signin|https-only)`)
}

const admin: Command = {
  name: 'admin',
  startsDaemon: false,
  help: [
    '  seeyourai admin enroll [--bot NAME]  [whole computer] enroll the operator (DM a one-time code to your agent) for framework alerts',
    '  seeyourai admin show                 [whole computer] show who receives framework/status notifications (admin-only)',
  ],
  run: cmdAdmin,
}

// Enroll / show the OPERATOR (admin) who receives framework/status notifications.
async function cmdAdmin(args: string[]): Promise<void> {
  const sub = args[0] ?? 'show'
  if (sub === 'enroll') {
    const { values } = parseArgs(args.slice(1), { valueFlags: ['bot'] })
    const code = await adminEnroll(SEEYOURAI_HOME, BOTS_DIR, { bot: values.bot })
    process.exit(code)
  }
  if (sub === 'show') {
    await adminShow(SEEYOURAI_HOME, BOTS_DIR)
    return
  }
  die(`admin: unknown subcommand '${sub}' (enroll [--bot NAME] | show)`)
}

export const authCommands: Command[] = [auth, admin]
