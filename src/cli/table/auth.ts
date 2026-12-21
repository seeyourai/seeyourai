// `seeyourai auth|admin`: signing in to the dashboard, and who gets the operator's alerts.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../auth.ts')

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
  run: (args, daemon) => code().then(m => m.auth(args, daemon)),
}

const admin: Command = {
  name: 'admin',
  startsDaemon: false,
  help: [
    '  seeyourai admin enroll [--bot NAME]  [whole computer] enroll the operator (DM a one-time code to your agent) for framework alerts',
    '  seeyourai admin show                 [whole computer] show who receives framework/status notifications (admin-only)',
  ],
  run: (args, daemon) => code().then(m => m.admin(args, daemon)),
}

export const authCommands: Command[] = [auth, admin]
