// `seeyourai auth` — the operator side of logging in.
//
// The bootstrap problem: to register a passkey in a browser you must already be
// trusted, but before the first passkey exists there is nothing to be trusted
// BY. This command is the answer — proving you have a shell on the host stands
// in for the credential you do not have yet. Everything else here exists so that
// the one irreversible-feeling step (turning enforcement on) is preceded by a
// step that proves it will work.

import {
  accessProfile,
  authDir,
  httpsOnlyOn,
  lockedTo,
  createEnrollment,
  enforceMarkerPath,
  hashPassword,
  isConfigured,
  loadAuth,
  pinProblem,
  remoteSignInMethods,
  requireBlocker,
  signInMode,
  type AuthState,
  type ListedHost,
  revokeAllSessions,
  setRecoveryCode,
  updateAuth,
  terminalOn,
  verifyPassword,
  verifyRecovery,
  withoutPinSessions,
  keysOfLiveSessions,
  ENROLL_TTL_MS,
  type AccessProfile,
  type PersonRecord, nothingSetUp } from './auth-store.ts'
import { SIGN_IN_OFF_FOR_PERSON, whyNotRelaxSignIn } from './people.ts'
import { personByRef } from './people-cli.ts'
import { inAgentSession } from '../lib/core/agent-session.ts'
import { addListedHost, removeListedHost, type Tailnet } from './host-credential.ts'
import { createLocalLink } from './local-link.ts'
import { loopbackRisks } from './loopback-risks.ts'
import { addShortSignIn, initShortSignIn, loadShortSignIn, removeShortSignIn, shortSignInPath } from './short-signin.ts'
import { DEFAULT_DEVICE_SCOPE, isSessionScope, SCOPE_LABELS, type SessionScope } from './scope-policy.ts'
import { createDeviceRequestStore, grantOwnerByHandle, listSessions, PERSON_DEVICE_TEXT, ownerHandles, revokeHandle, revokeOwnerSessions } from './device-requests.ts'

export type AuthCliDeps = {
  seeyouraiHome?: string
  /** Where the operator should go to enrol, e.g. https://host.ts.net:4301 */
  dashboardUrl?: string | null
  now?: number
  /** Which machines are on the tailnet; injectable so tests never ask the real one. */
  tailnet?: Tailnet
  /** Ways somebody else could look like this machine; default asks the local Tailscale. */
  risks?: () => Promise<string[]>
  /** Whether the daemon's TLS listener is currently serving; injectable so tests never probe ports. */
  tlsServing?: () => Promise<boolean> | boolean
  /** The dashboard's plain-http port on this computer: where the one-time link for its own browser points. */
  port?: number
}

/** What a terminal gives the owner check: is it a real one, and a way to ask without echoing. */
export type OwnerTerminal = {
  isTTY: boolean
  ask: (question: string) => Promise<string>
  wait?: (ms: number) => Promise<void>
  /**
   * Touch ID, or the Mac login password, through the system's sign-in sheet; true = the owner passed
   * it. Only given on a Mac that has it (access/touch-id.ts); absent = the PIN, password or
   * recovery code only. It is used only after the isTTY check, and its answer is never kept.
   */
  touchId?: (what: string) => Promise<boolean>
  /** Did the answer just given end with the Return key? Ctrl-D or a closed input never opens the sheet. Absent = no. */
  returned?: () => boolean
  /** The environment to look in for an agent's markers (default: this process's). */
  env?: Readonly<Record<string, string | undefined>>
}


/**
 * Before the CLI changes who can get in: the owner, at a real terminal, with the PIN, password or
 * recovery code. A program without a terminal (a bot's command, a script) is refused, so a bot
 * asked in chat to let a device in cannot do it this way either. With nothing set up yet a
 * terminal is enough (that is how the first PIN is set); with only passkeys, too (a passkey
 * cannot be checked here). null = go ahead; otherwise why not.
 */
export async function ownerAtTerminal(deps: AuthCliDeps, t: OwnerTerminal, action: string | null = null, o: { sheetAlways?: boolean } = {}): Promise<string | null> {
  const refuse = 'Refusing: this changes who can get in to this computer, so only its owner does it, in a terminal on\n' +
    '  this computer, with its PIN, password or recovery code (whichever is set: seeyourai auth status). An agent or script cannot.\n' +
    '  From a browser: sign in on the dashboard and use its Access page.\n'
  // An agent can get a terminal of its own (a pseudo-terminal), so a terminal alone proves nothing.
  if (inAgentSession(t.env ?? process.env)) return refuse
  if (!t.isTTY) return refuse
  const state = await loadAuth(authDir(deps.seeyouraiHome))
  if (state.damaged) return 'Refusing: the sign-in file is damaged, so the PIN cannot be checked. See: seeyourai auth status\n'
  if (state.pinHash === null && state.passwordHash === null && state.recoveryHash === null) {
    // Nothing set up: a terminal is enough, except where the action must always ask (sign-in for this Mac's browser): there the sheet is it.
    if (!(o.sheetAlways && action !== null)) return null
    if (t.touchId === undefined) return 'Refusing: this needs Touch ID or a PIN or password, and neither is available here. Set a PIN or password first (seeyourai auth pin), or run this in a normal Terminal window with Touch ID.\n'
    return (await t.touchId(action).catch(() => false)) ? null : 'Not done: Touch ID or the Mac password was not confirmed.\n'
  }
  const sheet = action !== null && t.touchId !== undefined
  const asked = ownerAsk(state, sheet)
  const said = (await t.ask(`${asked.said}: `)).trim()
  // Return alone, on a Mac with Touch ID: the system sheet. It grants what a right PIN grants here, nothing more.
  // Return, not Ctrl-D or a closed input. A pseudo-terminal cannot tell a key press from a byte
  // fed to it, so this is no guard against an agent: the environment, parent-process and tmux
  // checks are (see access/touch-id.ts), and the sheet names what it approves.
  let sheetFailed = false
  if (!said && sheet && t.returned?.() === true) {
    if (await t.touchId!(action!).catch(() => false)) return null
    sheetFailed = true
  }
  if (said && ((await verifyPassword(said, state.pinHash)) || (await verifyPassword(said, state.passwordHash)) || (await verifyRecovery(state, said)))) return null
  // Slow down guessing by a program that found a terminal.
  await (t.wait ?? (ms => new Promise(r => setTimeout(r, ms))))(2000)
  return sheetFailed ? 'Not changed: Touch ID or the Mac password was not confirmed.\n' : `Not changed: that is not the ${asked.names} here.\n`
}

/**
 * `seeyourai auth browser`, after the owner check: a one-time link for the browser on this Mac,
 * good for 2 minutes and once, with a code to match on the page (access/local-link).
 */
export async function authBrowser(deps: AuthCliDeps = {}): Promise<string> {
  const link = await createLocalLink(authDir(deps.seeyouraiHome), deps.now ?? Date.now())
  return [
    "Sign-in for this Mac's browser. Open this link in the browser on THIS Mac, within 2 minutes (it works once):",
    '',
    `  http://localhost:${deps.port ?? 4300}/auth/local/${link.token}`,
    '',
    `The page shows the code ${link.code}. Continue only if they match.`,
    'There, press "Add a passkey (Touch ID)". After that this browser signs in with Touch ID at localhost.',
    '',
  ].join('\n')
}

/**
 * What the owner prompt asks for, from what this computer really has: never a bare "PIN or
 * password" when there is no PIN. `said` is the question (with a line before it when something is
 * missing); `names` finishes "that is not the ...". A passkey cannot be given at a terminal, so it
 * is named only to say so.
 */
export function ownerAsk(state: Pick<AuthState, 'pinHash' | 'passwordHash' | 'recoveryHash'>, touchId = false): { said: string; names: string } {
  const have: string[] = []
  if (state.pinHash !== null) have.push('PIN')
  if (state.passwordHash !== null) have.push('password')
  if (state.recoveryHash !== null) have.push('recovery code')
  const join = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}` : xs[0]!
  const list = join(have)
  const missing: string[] = []
  if (state.pinHash === null) missing.push('PIN')
  if (state.passwordHash === null) missing.push('password')
  if (touchId) {
    const lead = missing.length ? `This Mac has no ${missing.join(' or ')}. ` : ''
    return { said: `${lead}Use ${join(['Touch ID', ...have])}, to confirm it is you. Press Return for Touch ID (or this Mac's login password), or type it`, names: list }
  }
  const lead = missing.length ? `No ${missing.join(' or ')} is set on this computer. ` : ''
  return { said: `${lead}Your ${list}, to confirm it is you`, names: list }
}

const PROFILE_LINE: Record<AccessProfile, string> = {
  locked: 'Profile: LOCKED — every browser signs in, this computer\'s too; trusted-address settings in the environment are ignored.',
  home: 'Profile: HOME — as sign-in is set below. Lock it down (owner, at a terminal): seeyourai auth profile locked',
}

/** `seeyourai auth profile [locked|home]`: show it, or (the owner, see ownerAtTerminal) change it. */
export async function authProfile(want: AccessProfile | null, deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  if (want === null) {
    const s = await loadAuth(dir)
    return `${PROFILE_LINE[accessProfile(s)]}\nTerminal: ${terminalOn(s) ? 'on' : 'off'}\n`
  }
  let refusal = ''
  const state = await updateAuth(dir, s => {
    if (want === 'locked' && !isConfigured(s)) { refusal = 'Refusing: Locked needs a way to sign in, and none is set up. First: seeyourai auth pin\n'; return null }
    return accessProfile(s) === want ? null : lockedTo(s, want)
  })
  if (refusal) return refusal
  return want === 'locked'
    ? `${PROFILE_LINE.locked}\nTerminal: ${terminalOn(state) ? 'on' : 'off'}. Browsers signed in stay so; others are asked to sign in.\n`
    : `${PROFILE_LINE.home}\n${MODE_LINE[signInMode(state)]}\n`
}

/** `seeyourai auth terminal [on|off]`: the dashboard's Terminal tab (a shell as you). */
export async function authTerminal(want: boolean | null, deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const state = want === null ? await loadAuth(dir) : await updateAuth(dir, s => ({ ...s, terminal: want }))
  return `Terminal: ${terminalOn(state) ? 'on — a shell as you, from the dashboard' : 'off'}\n`
}

/** `seeyourai auth remote-signin [pin,password|none]`: allow PIN/password sign-in from other devices. */
export async function authRemoteSignIn(want: string | null, deps: AuthCliDeps = {}): Promise<{ ok: boolean; text: string }> {
  const dir = authDir(deps.seeyouraiHome)
  if (want === null) {
    const r = remoteSignInMethods(await loadAuth(dir))
    return { ok: true, text: `Remote sign-in (PIN/password from other devices): pin ${r.pin ? 'on' : 'off'}, password ${r.password ? 'on' : 'off'}\n` }
  }
  const parts = want.split(',').map(p => p.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return { ok: false, text: 'usage: seeyourai auth remote-signin [pin,password | pin | password | none]\n' }
  const off = parts.length === 1 && (parts[0] === 'none' || parts[0] === 'off')
  if (!off && parts.some(p => p !== 'pin' && p !== 'password')) {
    return { ok: false, text: `unknown method in '${want}' — use pin, password, pin,password, or none\n` }
  }
  const next = off ? { pin: false, password: false } : { pin: parts.includes('pin'), password: parts.includes('password') }
  await updateAuth(dir, s => ({ ...s, remoteSignIn: next }))
  return { ok: true, text: `Remote sign-in: pin ${next.pin ? 'on' : 'off'}, password ${next.password ? 'on' : 'off'}\n` }
}

/** `seeyourai auth https-only [on|off]`: require HTTPS (port 4301) for other devices. */
export async function authHttpsOnly(want: boolean | null, deps: AuthCliDeps = {}): Promise<{ ok: boolean; text: string }> {
  const dir = authDir(deps.seeyouraiHome)
  if (want === null) {
    const on = httpsOnlyOn(await loadAuth(dir))
    return { ok: true, text: `HTTPS-only (other devices): ${on ? 'on — other devices must use HTTPS' : 'off — plain HTTP is allowed for other devices'}\n` }
  }
  if (want) {
    const serving = deps.tlsServing ? await deps.tlsServing() : false
    if (!serving) {
      return {
        ok: false,
        text:
          'Refusing: no TLS listener is serving right now, so turning HTTPS-only on would lock out other devices.\n' +
          '  Set up HTTPS first: seeyourai tls setup (or seeyourai tls setup --self-signed). The dashboard starts serving it by itself.\n',
      }
    }
  }
  await updateAuth(dir, s => ({ ...s, httpsOnly: want }))
  return {
    ok: true,
    text: want
      ? 'HTTPS-only (other devices): on — plain HTTP on port 4300 now answers only this computer and host-to-host calls.\n'
      : 'HTTPS-only (other devices): off — plain HTTP is allowed for other devices.\n',
  }
}

const MODE_LINE = {
  off: 'Sign-in: OFF — everyone on this machine, your tailnet and your trusted networks gets in without one.',
  watch: 'Sign-in: WATCH — nobody is refused; the dashboard log says who would be ("SIGN-IN WATCH").',
  on: 'Sign-in: REQUIRED — every device but this machine itself.',
}

export async function authStatus(deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const state = await loadAuth(dir)
  const out: string[] = []
  if (state.damaged) {
    return [
      `Sign-in: ⚠ ${dir}/auth.json is damaged. Until it is fixed sign-in counts as REQUIRED and nobody is signed in;`,
      '  this machine itself is let in (http://localhost). Put back a good copy. To start over instead, move the file away AND delete',
      `  ${enforceMarkerPath(dir)} (it records that sign-in was required, so a missing file is not read as "never set up").`,
    ].join('\n') + '\n'
  }
  out.push(PROFILE_LINE[accessProfile(state)])
  if (!isConfigured(state)) {
    out.push(accessProfile(state) === 'locked' ? 'Login: NOT SET UP — nobody can sign in yet, not even here.' : 'Login: NOT SET UP — the dashboard is open to anyone inside the network perimeter.')
    out.push('  start here:  seeyourai auth pin')
    if (signInMode(state) !== 'off' && accessProfile(state) === 'home') out.push(MODE_LINE[signInMode(state)])
    out.push(...hostLines(state))
    return out.join('\n') + '\n'
  }
  if (accessProfile(state) === 'home') out.push(MODE_LINE[signInMode(state)])
  out.push(`Login: configured — ${state.pinHash ? 'PIN, ' : ''}${state.credentials.length} passkey(s)${state.passwordHash ? ' + password fallback' : ''}`)
  for (const c of state.credentials) {
    const used = c.lastUsedAt ? new Date(c.lastUsedAt).toISOString().slice(0, 16).replace('T', ' ') : 'never used'
    out.push(`  · ${c.label}${c.localOnly ? ' (localhost only)' : ''} — added ${new Date(c.createdAt).toISOString().slice(0, 10)}, ${used}`)
  }
  if (!state.recoveryHash && state.credentials.length > 0) {
    // Worth nagging about: a passkey lives in one device's secure enclave, so
    // without this a lost phone means getting a shell on the host to recover.
    out.push('  ⚠ no recovery code set — run: seeyourai auth recovery')
  }
  const sessions = Object.keys(state.sessions).length
  out.push(`  ${sessions} active session(s)${sessions ? ' — revoke all with: seeyourai auth logout-all' : ''}`)
  if (!state.pinHash) out.push('  no PIN — set one with: seeyourai auth pin')
  if (!state.passwordHash) out.push('  no password fallback — set one with: seeyourai auth password')
  out.push(...hostLines(state))
  out.push(...(await shortSignInLines(authDir(deps.seeyouraiHome))))
  return out.join('\n') + '\n'
}

/** Mint a one-time code and print the instructions for using it. */
export async function authEnroll(deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const code = await createEnrollment(dir, deps.now)
  const minutes = Math.round(ENROLL_TTL_MS / 60000)
  const url = deps.dashboardUrl

  const lines = [
    '',
    `  Enrollment code:   ${code.slice(0, 3)} ${code.slice(3, 6)} ${code.slice(6)}`,
    `  Valid for:         ${minutes} minutes, one use`,
    '',
  ]
  if (url) {
    lines.push(`  On the device you want to unlock with — phone or laptop — open:`)
    lines.push(`    ${url}/login`)
    lines.push(`  enter the code, and confirm with your fingerprint or face.`)
  } else {
    // Being concrete about WHY there is no URL: passkeys are impossible without
    // a real domain, so this is the actionable next step, not a warning.
    lines.push('  ⚠ No HTTPS address is configured on this computer, so a passkey cannot be')
    lines.push('    registered yet — WebAuthn requires a real domain name and refuses to')
    lines.push('    run against an IP address.')
    lines.push('      seeyourai tls setup')
  }
  lines.push('')
  lines.push('  Nothing is locked yet. Enroll, sign in to check it works, and only then:')
  lines.push('    seeyourai auth require on')
  lines.push('')
  return lines.join('\n')
}

/** Set (or clear) the password fallback, for devices without biometrics. */
export async function authSetPassword(password: string | null, deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  if (password === null) {
    // Removing the only way in is a foot-gun worth refusing outright.
    const only = (s: AuthState) => !s.credentials.some(c => !c.localOnly) && !s.pinHash
    const state = await updateAuth(dir, s => (only(s) ? null : { ...s, passwordHash: null, ownerRevokes: (s.ownerRevokes ?? 0) + 1 }))
    if (only(state)) return 'Refusing: that is the only login method configured — you would lock yourself out.\n'
    return state.pinHash ? 'Password fallback removed. The PIN still works.\n' : 'Password fallback removed. Passkeys only.\n'
  }
  if (password.length < 12) {
    return 'Too short — use at least 12 characters. This is the fallback for a device with no biometrics,\nso it is the weakest way in and should not be guessable.\n'
  }
  const passwordHash = await hashPassword(password)
  await updateAuth(dir, s => ({ ...s, passwordHash, ownerRevokes: (s.ownerRevokes ?? 0) + 1 }))
  return 'Password fallback set (argon2id).\n'
}

/** Generate the single recovery code, shown once. */
export async function authRecovery(deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const code = await setRecoveryCode(dir)
  return [
    '',
    `  Recovery code:  ${code}`,
    '',
    '  Write it down somewhere that is not this machine and not the phone holding',
    '  your passkey — its whole purpose is to work when one of those is gone.',
    '  It is shown once. Generating a new one replaces it.',
    '',
  ].join('\n')
}

/** What `authPin` says when `onlyFirst` found a way to sign in already there. */
export const KEPT_SIGN_IN = 'A way to sign in was set meanwhile; kept that one.\n'

/**
 * Set the PIN, or with null turn it off. Here only: there is no route that does.
 * `onlyFirst`: set it only if there is still no way to sign in when it is written.
 */
export async function authPin(pin: string | null, deps: AuthCliDeps = {}, o: { onlyFirst?: boolean } = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  if (pin === null) {
    let said = ''
    await updateAuth(dir, s => {
      if (!s.pinHash) { said = 'There is no PIN.\n'; return null }
      if (signInMode(s) === 'on' && !isConfigured({ ...s, pinHash: null })) {
        said = 'Refusing: sign-in is required and the PIN is the only way to. First: seeyourai auth require off\n'
        return null
      }
      said = 'PIN off. Browsers that used it stay signed in; end that with: seeyourai auth logout-all\n'
      return { ...s, pinHash: null, ownerRevokes: (s.ownerRevokes ?? 0) + 1 }
    })
    return said
  }
  const problem = pinProblem(pin)
  if (problem) return `Not set: ${problem}.\n`
  const pinHash = await hashPassword(pin)
  let before: AuthState | undefined
  let kept = false
  const state = await updateAuth(dir, s => { if (o.onlyFirst && !nothingSetUp(s)) { kept = true; return null } before = s; const next: AuthState = { ...s, pinHash, ownerRevokes: (s.ownerRevokes ?? 0) + 1, ...(s.pinHash ? { sessions: withoutPinSessions(s.sessions) } : {}) }; return s.deviceKeys ? { ...next, deviceKeys: keysOfLiveSessions(next) } : next })
  if (kept) return KEPT_SIGN_IN
  const had = !!before?.pinHash
  return [
    `PIN ${had ? 'changed' : 'set'}.${had ? ' Browsers that signed in with the old PIN were signed out.' : ''}`,
    ...(had || before?.passwordHash ? [] : [
      'From now on devices on your local network that were refused until now (HTTP 403) get a sign-in page,',
      'and may try this PIN there. A right one lets them in, whether sign-in is required or not.',
    ]),
    ...(signInMode(state) === 'on' ? [] : [
      'Nothing is required yet. See who would be refused, then switch on:',
      '  seeyourai auth require watch',
      '  seeyourai auth require on',
    ]),
  ].join('\n') + '\n'
}

/**
 * Turn the requirement on, off, or to watch.
 *
 * Refuses to lock a system with no way in — the check is cheap and the failure
 * it prevents is "shell into the host at midnight".
 */
export async function authRequire(want: 'on' | 'off' | 'watch', deps: AuthCliDeps = {}): Promise<string> {
  let refusal = ''
  const state = await updateAuth(authDir(deps.seeyouraiHome), s => {
    refusal = want === 'on' ? whyNotRequire(s) : ''
    if (want !== 'on') { const why = whyNotRelaxSignIn(s); if (why) refusal = `Refusing: ${why}\n` }
    if (!refusal && want !== 'on' && accessProfile(s) === 'locked') refusal = 'Refusing: this computer is Locked, so sign-in is always required. To change that: seeyourai auth profile home\n'
    return refusal ? null : { ...s, enforce: want === 'on', watch: want === 'watch' }
  })
  if (refusal) return refusal
  if (want === 'off') return 'Sign-in is no longer required. The dashboard is open to anyone inside the network perimeter.\n'
  const risks = await (deps.risks ?? loopbackRisks)().catch(() => [])
  const warnings = risks.length ? [...risks.map(r => `⚠ ${r}`), '  To ask this machine itself to sign in too: SEEYOURAI_TRUST_LOOPBACK=0 in the daemon\'s environment, then restart it.'] : []
  if (want === 'watch') return ['Watching: nobody is refused. The dashboard log says who would be, once a day for each caller and page ("SIGN-IN WATCH").', ...warnings].join('\n') + '\n'
  return [
    'Sign-in is now REQUIRED on every device but this machine itself.',
    'Browsers already signed in stay so, and so do open chat connections until they reconnect.',
    'End sign-ins with: seeyourai auth logout-all',
    ...(state.pinHash && !state.passwordHash && !state.credentials.some(c => !c.localOnly) ? [
      '⚠ The PIN is the only way in. Ten wrong ones a day, by anybody who can reach the sign-in page, close it for everyone for a while;',
      '  away from this machine you would then need a device approval from someone here, and asking for one can be used up too. Set a second way: seeyourai auth password',
    ] : []),
    ...warnings,
    state.hosts.length
      ? `Other hosts let in: ${state.hosts.map(h => `${h.name} (${grants(h)})`).join(', ')}`
      : 'Mail from other computers is refused until they are listed (enrolled workers excepted): seeyourai auth hosts add <name>',
  ].join('\n') + '\n'
}

function whyNotRequire(s: AuthState): string {
  if (requireBlocker(s) === 'no-credential') return 'Refusing: no PIN, password or passkey is set up, so no other device could get in.\n  Run: seeyourai auth pin\n'
  if (s.credentials.some(c => !c.localOnly) && !s.recoveryHash && !s.passwordHash && !s.pinHash) {
    return [
      'Refusing: your only way in would be a passkey on a single device, with no',
      'PIN, recovery code or password. Lose or wipe that device and the dashboard is',
      'unreachable except from this computer.',
      '',
      '  seeyourai auth pin           (recommended)',
      '  seeyourai auth recovery',
      '  seeyourai auth password',
      '',
    ].join('\n')
  }
  return ''
}

const grants = (h: ListedHost) => (h.chat ? 'mail and chat' : 'mail')

function hostLines(state: AuthState): string[] {
  if (!state.hosts.length) return ['Other computers trusted here (their mail is taken; with sign-in required they are let in for it): none (seeyourai auth hosts add <name>)']
  return ['Other computers trusted here (their mail is taken; with sign-in required they are let in for it):', ...state.hosts.map(h => `  · ${h.name} — ${grants(h)}, since ${when(h.addedAt)}`)]
}

/** `seeyourai auth hosts [add NAME [--chat] | remove NAME]` (access/host-credential). */
export async function authHosts(args: readonly string[], deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const chat = args.includes('--chat')
  const [verb, name, ...more] = args.filter(a => a !== '--chat')
  const usage = 'usage: seeyourai auth hosts [add NAME [--chat] | remove NAME]\n'
  if (verb === undefined) return chat ? usage : hostLines(await loadAuth(dir)).join('\n') + '\n'
  if ((verb !== 'add' && verb !== 'remove') || !name || more.length || (chat && verb !== 'add')) return usage
  if (verb === 'add') {
    const r = await addListedHost(dir, name, { chat, tailnet: deps.tailnet, now: deps.now })
    if ('error' in r) return `Not added: ${r.error}\n`
    const n = r.host
    const host = r.host
    return [
      `Added ${n.name}: ${grants(host)}.`,
      `Anything running on that machine can now send mail to the agents here and see which agents there are.`,
      ...(chat ? [
        `⚠ It can also read and write the chats here. What it sends reaches an agent as if a person had typed it, marked only as coming from ${n.name}.`,
        `  If ${n.name} does not require sign-in itself, then everybody who can open ITS dashboard can do that too, and it may be your whole tailnet.`,
        `  Run \`seeyourai auth require on\` there first.`,
      ] : [`No chat: the agents here do not work from ${n.name}'s dashboard. To allow it: seeyourai auth hosts add ${n.name} --chat`]),
      `For the other direction, run the same on ${n.name} with this machine's name.`,
    ].join('\n') + '\n'
  }
  const gone = name.toLowerCase()
  const there = await removeListedHost(dir, name)
  return there ? `Removed ${gone}.\n` : `No host '${name}' on the list.\n`
}

export async function authLogoutAll(deps: AuthCliDeps = {}): Promise<string> {
  const n = await revokeAllSessions(authDir(deps.seeyouraiHome))
  return `Revoked ${n} session(s). Every signed-in browser will have to authenticate again.\n`
}

export async function authRemove(label: string, deps: AuthCliDeps = {}): Promise<string> {
  let said = ''
  await updateAuth(authDir(deps.seeyouraiHome), s => {
    const match = s.credentials.filter(c => c.label.toLowerCase().includes(label.toLowerCase()))
    if (match.length === 0) { said = `No passkey matching "${label}".\n`; return null }
    if (match.length > 1) { said = `"${label}" matches ${match.length} passkeys: ${match.map(m => m.label).join(', ')}. Be more specific.\n`; return null }
    const remaining = s.credentials.filter(c => c.id !== match[0]!.id)
    if (!match[0]!.localOnly && !remaining.some(c => !c.localOnly) && !s.passwordHash && !s.pinHash) {
      said = 'Refusing: that is the last passkey and there is no PIN or password — you would lock yourself out.\n  Set one first: seeyourai auth pin\n'
      return null
    }
    said = `Removed "${match[0]!.label}". ${remaining.length} passkey(s) left.\n`
    return { ...s, credentials: remaining }
  })
  return said
}

/** `seeyourai auth short-signin [add IP LABEL | remove IP | init]` (access/short-signin). */
export async function authShortSignIn(args: readonly string[], deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const [verb, ip, ...label] = args
  const usage = 'usage: seeyourai auth short-signin [add IP [LABEL] | remove IP | init]\n'
  if (verb !== undefined) {
    const err = verb === 'add' && ip ? await addShortSignIn(dir, ip, label.join(' '))
      : verb === 'remove' && ip ? await removeShortSignIn(dir, ip)
      : verb === 'init' ? await initShortSignIn(dir)
      : usage
    if (err) return err === usage ? err : `Not changed: ${err}\n`
  }
  return (await shortSignInLines(dir)).join('\n') + '\n'
}

async function shortSignInLines(dir: string): Promise<string[]> {
  const list = await loadShortSignIn(dir)
  if (list.state === 'missing') return ['Short sign-ins: ⚠ no list, so EVERY sign-in lasts 2 hours.', '  start one:  seeyourai auth short-signin init']
  if (list.state === 'corrupt') return [`Short sign-ins: ⚠ the list is damaged (${list.error}), so EVERY sign-in lasts 2 hours.`, `  fix or remove: ${shortSignInPath(dir)}`]
  if (!list.devices.length) return ['Short sign-ins (2 hours): no devices listed']
  return ['Short sign-ins (2 hours):', ...list.devices.map(d => `  · ${d.ip}${d.label ? ` "${d.label}"` : ''}`)]
}

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')

/**
 * `seeyourai auth devices` — pending device-approval requests and every live
 * session (approved devices first). Never prints a secret, token or digest.
 */
export async function authDevices(deps: AuthCliDeps = {}): Promise<string> {
  const dir = authDir(deps.seeyouraiHome)
  const now = deps.now ?? Date.now()
  const requests = await createDeviceRequestStore(dir).list(now)
  const pending = requests.filter(r => r.status === 'pending')
  const out: string[] = ['Pending device requests:']
  if (!pending.length) out.push('  (none)')
  for (const r of pending) {
    out.push(`  · ${r.code}  ${r.name ? `"${r.name}" ` : ''}${r.device} from ${r.ip}${r.hostname ? ` (${r.hostname})` : ''} — expires ${when(r.expiresAt)}${r.shortSignIn ? `  ⚠ short sign-in: ${r.shortSignIn.label || '(unlabelled)'}` : ''}`)
    out.push(`      id ${r.id}   approve: seeyourai auth devices approve ${r.code}   or: deny ${r.code}   or the Access page`)
  }
  const sessions = listSessions(await loadAuth(dir), undefined, now)
  const devices = sessions.filter(s => s.kind === 'device')
  const logins = sessions.filter(s => s.kind === 'login')
  out.push('', 'Approved devices:')
  if (!devices.length) out.push('  (none)')
  for (const s of devices) out.push(`  · ${s.id}  ${s.label} [${SCOPE_LABELS[s.scope]}] — from ${s.ip ?? '?'}${s.hostname ? ` (${s.hostname})` : ''}, since ${when(s.createdAt)}, expires ${when(s.expiresAt)}`)
  out.push('', 'Other signed-in sessions (PIN / password / passkey):')
  if (!logins.length) out.push('  (none)')
  for (const s of logins) out.push(`  · ${s.id}  ${s.label} [${SCOPE_LABELS[s.scope]}] — since ${when(s.createdAt)}, expires ${when(s.expiresAt)}`)
  out.push('', 'Revoke one with: seeyourai auth devices revoke <id>')
  return out.join('\n') + '\n'
}

/** `seeyourai auth devices approve|deny <code|id>`. ok = it was done. */
export async function authDeviceDecide(what: string, verdict: 'approved' | 'denied', deps: AuthCliDeps = {}, scope?: SessionScope, person?: string): Promise<{ ok: boolean; text: string }> {
  if (verdict === 'approved' && scope !== undefined && !isSessionScope(scope)) {
    return { ok: false, text: `Unknown scope '${scope}' — use owner, full, no-terminal, or chat.\n` }
  }
  if (person !== undefined && (verdict !== 'approved' || scope !== undefined)) return { ok: false, text: "A person's device has no level of its own: give --person or --scope, not both (and --person only with approve).\n" }
  const store = createDeviceRequestStore(authDir(deps.seeyouraiHome))
  const now = deps.now ?? Date.now()
  // Approving for a person: the person must exist as a member with agents, and sign-in must be required (else the network, not the person's agents, holds the device).
  let forPerson: PersonRecord | undefined
  if (person !== undefined) {
    const state = await loadAuth(authDir(deps.seeyouraiHome))
    const p = personByRef(state, person)
    if (!p.ok) return p
    if (p.person.role !== 'member') return { ok: false, text: `${p.person.name} is not a member: only a member can have a device approved for them.\n` }
    if (!p.person.agents.length) return { ok: false, text: `${p.person.name} has no agents yet: add one first (seeyourai people agents ${JSON.stringify(p.person.name)} --add helperbot).\n` }
    if (signInMode(state) !== 'on') return { ok: false, text: SIGN_IN_OFF_FOR_PERSON + '\n' }
    forPerson = p.person
  }
  const asked = what.trim().toUpperCase()
  const found = (await store.list(now)).filter(r => r.id === what || ((r.status === 'pending' || (verdict === 'denied' && (r.status === 'approved' || r.status === 'approved-member'))) && r.code.toUpperCase() === asked))
  if (found.length !== 1) return { ok: false, text: found.length ? `More than one request has that code; give its id.\n` : `No pending request ${what.slice(0, 40)}  (see: seeyourai auth devices)\n` }
  const r = found[0]!
  const chosen = verdict === 'approved' && !forPerson ? (scope ?? DEFAULT_DEVICE_SCOPE) : undefined
  const d = forPerson ? await store.decide(r.id, 'approved-member', now, undefined, undefined, { personId: forPerson.id }) : await store.decide(r.id, verdict, now, chosen)
  if (d.kind === 'not-found') return { ok: false, text: 'That request is gone.\n' }
  if (d.kind === 'expired') return { ok: false, text: 'That request has expired.\n' }
  if (d.kind === 'already') return { ok: false, text: `It is already ${d.status}.\n` }
  if (d.kind === 'not-https') return { ok: false, text: 'Not changed: that request was made over plain http, so it cannot be approved as Owner. Have the person ask again from the https address, then approve it with --scope owner.\n' }
  const who = `${d.request.code}: ${d.request.name ? `"${d.request.name}" ` : ''}${d.request.device} from ${d.request.ip}`
  if (forPerson) return { ok: true, text: `Approved ${who} for ${forPerson.name}, who may talk with ${forPerson.agents.map(x => x.name).join(', ')} and nothing else. That browser is let in when its page next asks.\n` }
  return { ok: true, text: verdict === 'approved' ? `Approved ${who} (${SCOPE_LABELS[chosen!]}). That browser is let in when its page next asks.${chosen === 'owner' ? '\nOwner is granted only on the https address, for 30 days, and the other Owner devices are told.' : ''}\n` : `Denied ${who}.\n` }
}

export async function authDeviceRevoke(id: string, deps: AuthCliDeps = {}): Promise<string> {
  if (!/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(id)) return `Not a session id: ${id.slice(0, 40)}  (see: seeyourai auth devices)\n`
  const dir = authDir(deps.seeyouraiHome)
  const n = await revokeHandle(dir, createDeviceRequestStore(dir), id)
  return n ? `Revoked ${id}. That browser must sign in (or ask) again.\n` : `No live session ${id}.\n`
}

/** What `auth owner` says about when an Owner device's Owner ends. */
const ownerLine = (s: { id: string; label: string; kind: string; ownerUntil?: number; expiresAt: number }) =>
  `  · ${s.id}  ${s.label} — ${s.kind === 'device' ? `approved device, Owner until ${when(s.ownerUntil ?? s.expiresAt)}` : `signed in, until ${when(s.expiresAt)}`}`

/**
 * `seeyourai auth owner [grant <id> | revoke <id> | revoke --all]`: who is Owner, make an approved
 * device Owner (30 days, HTTPS only), or take Owner away at once. The terminal's own proof (PIN,
 * password, Touch ID) was asked by the caller; this computer's console is never an Owner session, so
 * `revoke --all` cannot lock the owner out of it. The other Owner devices are told by the daemon.
 */
export async function authOwner(args: readonly string[], deps: AuthCliDeps = {}): Promise<{ ok: boolean; text: string }> {
  const dir = authDir(deps.seeyouraiHome)
  const now = deps.now ?? Date.now()
  const [verb, what] = args
  if (verb === 'grant') {
    if (!what || !/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(what)) return { ok: false, text: 'usage: seeyourai auth owner grant <device id>   (see: seeyourai auth devices)\n' }
    const r = await grantOwnerByHandle(dir, what, now)
    switch (r.kind) {
      case 'ok': return { ok: true, text: `${r.device} is now Owner until ${when(r.until)}. The other Owner devices and your alert channel are told.\n` }
      case 'not-found': return { ok: false, text: `No live device ${what.slice(0, 40)}  (see: seeyourai auth devices)\n` }
      case 'not-a-device': return { ok: false, text: 'Only an approved device is raised to Owner; a sign-in with the PIN, password or a passkey is Owner already.\n' }
      case 'already-owner': return { ok: false, text: 'That device is already Owner.\n' }
      case 'person-device': return { ok: false, text: `${PERSON_DEVICE_TEXT(r.person)}\n` }
      case 'not-https': return { ok: false, text: 'Not changed: Owner is only granted to a device that is on the HTTPS address. Have it ask for access again from the https address, and approve it with --scope owner.\n' }
    }
  }
  if (verb === 'revoke') {
    if (what === '--all') {
      const gone = await revokeOwnerSessions(dir, now)
      return { ok: true, text: `Signed out ${gone.length} Owner session(s). No sign-in method was touched, so you can still sign in here.\n` }
    }
    if (!what || !/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(what)) return { ok: false, text: 'usage: seeyourai auth owner revoke <id> | --all\n' }
    const wasOwner = ownerHandles(await loadAuth(dir), now).includes(what)
    if (!wasOwner) return { ok: false, text: `${what.slice(0, 40)} is not an Owner session (see: seeyourai auth owner)\n` }
    const n = await revokeHandle(dir, createDeviceRequestStore(dir), what)
    return n ? { ok: true, text: `Signed out ${what}. That browser must sign in (or ask) again.\n` } : { ok: false, text: `No live session ${what}.\n` }
  }
  if (verb !== undefined) return { ok: false, text: 'usage: seeyourai auth owner [grant <id> | revoke <id> | revoke --all]\n' }
  const owners = listSessions(await loadAuth(dir), undefined, now).filter(s => s.scope === 'owner')
  return { ok: true, text: ['Owner sessions:', ...(owners.length ? owners.map(ownerLine) : ['  (none)']), '', 'Make a device Owner: seeyourai auth owner grant <id>.  Sign them out: seeyourai auth owner revoke <id> | --all\n'].join('\n') }
}
