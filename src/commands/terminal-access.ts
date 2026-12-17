// MAY THIS BROWSER USE THE TERMINAL? Typing into a session, starting or ending an ad-hoc one,
// and the full terminal (/ws/terminal/<bot>) are as good as a shell on this computer, so each
// asks this, on the server, every time:
//
//   - an instance-wide Terminal switch set to off (auth.json `terminal: false`, where a version
//     has one): no, for everybody. It is the upper bound; the per-device switch only narrows.
//   - sign-in not required here (off, or only watched): yes, as before this switch existed.
//     The network is the only lock then, and a switch per device would be no lock at all.
//   - sign-in required:
//       someone at this machine itself (the gate's `loopback`): yes, they have tmux anyway;
//       a localhost session: only while its sign-in is under 5 minutes old, or inside the gate's window at the computer;
//       a signed-in session: its `terminal` capability (lib/access/capabilities), set on the devices page;
//       anything else (another computer's daemon, the sign-in pages): no.
//
// Reading a pane (GET /api/terminal/<bot>) is not asked: it shows, it does not act.
// Only a signed-in session can change it (device-routes, POST /api/devices/capability), so
// no bot, mail, chat or tool can.

import { digest, loadAuth, signInMode } from '../lib/access/auth-store.ts'
import { capabilityOn } from '../lib/access/capabilities.ts'
import { sessionHandle } from '../lib/access/device-requests.ts'
import { FRESH_PROOF_MS, lastProofAt, sessionScope } from '../lib/access/scope-policy.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'
import { hasFullAccess, type RouteCtx } from './route-kit.ts'

export type TerminalRefusal = 'instance-off' | 'no-session' | 'device-off'

/** What the page says, for each refusal: what to do about it. */
export const TERMINAL_REFUSAL_TEXT: Record<TerminalRefusal, string> = {
  'instance-off': 'Terminal is turned off for this whole computer.',
  'no-session': 'Only a signed-in browser can use the terminal here. Sign in first.',
  'device-off': 'Terminal is off for this device. Turn it on in Sign-in & devices.',
}

/** Who was let in: a session's handle and label, or how else (no session to name). */
export type TerminalGrant = { ok: true; who: string; handle: string | null }
export type TerminalVerdict = TerminalGrant | { ok: false; reason: TerminalRefusal; error: string }

const refuse = (reason: TerminalRefusal): TerminalVerdict => ({ ok: false, reason, error: TERMINAL_REFUSAL_TEXT[reason] })

/** The verdict for this request. `held`: for a terminal already open (fresh when it opened): a localhost session's age is not counted again. Reads auth.json every time, so a switch turned off counts at once. */
export async function terminalPermission(req: Request, ctx: RouteCtx, authDirPath: string, now = Date.now(), o: { held?: boolean } = {}): Promise<TerminalVerdict> {
  if (!hasFullAccess(ctx.access)) return refuse('no-session')
  const state = await loadAuth(authDirPath)
  if ((state as { terminal?: unknown }).terminal === false) return refuse('instance-off')
  if (signInMode(state) !== 'on') return { ok: true, who: 'sign-in off', handle: null }
  if (ctx.via === 'loopback' && ctx.profile !== 'locked') return { ok: true, who: 'this computer', handle: null }
  // A session, or a router used without the gate (it checked the session itself).
  if (ctx.via !== undefined && ctx.via !== 'session') return refuse('no-session')
  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  if (!token) return refuse('no-session')
  const key = await digest(token)
  const s = Object.hasOwn(state.sessions, key) ? state.sessions[key] : undefined
  if (!s || s.expiresAt <= now) return refuse('no-session')
  // Made at localhost, its cookie reaches every localhost port: the shell needs a sign-in under 5 minutes old, or the
  // owner at the computer itself inside the window (the gate says so for this very session: `localWindow`, which needs
  // the window key only this dashboard's page holds). Without that, the gate let it in and this said "Sign in first",
  // and /login, seeing a signed-in browser, sent it straight back: a loop.
  const inWindow = ctx.localWindow === true && ctx.via === 'session' && ctx.sessionKey === key && s.kind !== 'device'
  if (!o.held && s.local && !inWindow && !(lastProofAt(s) !== undefined && now - lastProofAt(s)! >= 0 && now - lastProofAt(s)! < FRESH_PROOF_MS)) return refuse('no-session')
  const level = sessionScope(s)
  if (level !== 'full' && level !== 'owner') return refuse('device-off')
  if (!capabilityOn(s, 'terminal')) return refuse('device-off')
  const handle = sessionHandle(key, s)
  return { ok: true, who: `${s.label} [${handle}]`, handle }
}

/** The 403 for a refusal, with the reason the page shows. */
export function terminalRefusalResponse(v: Extract<TerminalVerdict, { ok: false }>): Response {
  return Response.json({ error: v.error, reason: v.reason }, { status: 403, headers: { 'cache-control': 'no-store' } })
}
