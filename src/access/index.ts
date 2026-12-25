// Who may do what on this computer: who is calling and how, whether they may do this, the people and devices that sign in,
// this computer's proof to itself and to other computers. Every other piece uses this file only (tests/layers.test.ts); the
// routes, commands and checks that run the sign-in are in ./app.ts, for the program that puts the pieces together.
//
//   const access = accessAt(home)
//   const refused = requireOwner(ctx)                       the route answers its refusal, or goes on when null
//   const who = await access.callerOf(req, ctx)             the device, person and way in, as the server worked them out
//   if (await access.signInOn()) ...                        is sign-in required here
//   appsAt(home).create('notes', ['helperbot'])             an app's token, which agents it may reach
//
// ./view.ts is the pure part the dashboard pages may use (level names, the words of a sign-in sheet).

import { type AuthState, authDir, loadAuth, signInMode } from './auth-store.ts'
import { addBotToApp, appsForBot, createAppToken, loadAppTokens, removeBotFromApp, revokeAppToken, verifyAppToken, parseBearer, type AppToken } from './app-tokens.ts'
import { sessionHandleOf } from './session-handle.ts'
import { senderOf, type SenderCtx } from './sender-request.ts'
import { terminalPermission, type TerminalVerdict } from './terminal-access.ts'
import type { RouteCtx } from './require.ts'
import type { Sender } from './sender.ts'
import { accessProfile, terminalOn } from './auth-store.ts'

/** The sign-in file of one computer, and the questions callers ask of it. Reads the file each time, so a change counts at once. */
export interface Access {
  /** The folder the sign-in files live in: for the pieces that keep their own files beside them (workers, mail trust). */
  dir: string
  /** The sign-in file as it is now. */
  state(): Promise<AuthState>
  /** Is sign-in required here. */
  signInOn(): Promise<boolean>
  /** Is the Terminal on for this whole computer. */
  terminalOn(): Promise<boolean>
  /** Is this computer in the Locked profile. */
  locked(): Promise<boolean>
  /** Who sent this request: the device, the person and how they got in. Worked out from the session, never from what the request says. */
  callerOf(req: Request, ctx: SenderCtx): Promise<Sender>
  /** May this request use the Terminal. */
  terminalPermission(req: Request, ctx: RouteCtx, now?: number, o?: { held?: boolean }): Promise<TerminalVerdict>
  /** The public handle of the live session this request carries, or null. */
  sessionHandleOf(req: Request, now?: number): Promise<string | null>
}

/** The same, for a sign-in folder already in hand. */
export function accessIn(dir: string): Access {
  const state = () => loadAuth(dir)
  return {
    dir,
    state,
    signInOn: async () => signInMode(await state()) === 'on',
    terminalOn: async () => terminalOn(await state()),
    locked: async () => accessProfile(await state()) === 'locked',
    callerOf: async (req, ctx) => senderOf(req, ctx, await state(), dir),
    terminalPermission: (req, ctx, now, o) => terminalPermission(req, ctx, dir, now, o),
    sessionHandleOf: (req, now) => sessionHandleOf(dir, req, now),
  }
}

/** This computer's sign-in files (the default home when none is given). */
export const accessAt = (home?: string): Access => accessIn(authDir(home))

/** The apps (other programs with a token) that may talk to agents here. The token is shown once, when it is made. */
export interface Apps {
  list(): ReturnType<typeof loadAppTokens>
  create(name: string, bots: string[], now?: number): ReturnType<typeof createAppToken>
  revoke(name: string): Promise<boolean>
  addBot(app: string, bot: string): ReturnType<typeof addBotToApp>
  removeBot(app: string, bot: string): ReturnType<typeof removeBotFromApp>
  /** The names of the apps that may reach this agent. */
  forBot(bot: string): Promise<string[]>
  /** The app an `Authorization: Bearer` header belongs to, or null. */
  whoIs(authorization: string | null | undefined): Promise<AppToken | null>
}

export function appsAt(home?: string): Apps {
  const dir = authDir(home)
  return {
    list: () => loadAppTokens(dir),
    create: (name, bots, now) => createAppToken(dir, name, bots, now),
    revoke: name => revokeAppToken(dir, name),
    addBot: (app, bot) => addBotToApp(dir, app, bot),
    removeBot: (app, bot) => removeBotFromApp(dir, app, bot),
    forBot: bot => appsForBot(dir, bot),
    whoIs: async authorization => verifyAppToken(await loadAppTokens(dir), parseBearer(authorization)),
  }
}
export { appMayUse, APP_NAME_RE, parseBearer } from './app-tokens.ts'
export type { AppToken } from './app-tokens.ts'

// The gate's answers: what it knew about the caller, and the refusals.
export {
  confirmItIsYou, CONFIRM_REASON, fromThisComputer, fullSessionRefusal, hasFullAccess, isFullSession, isOwnerSession, ownerSessionRefusal, requireFreshProof,
  requireFull, requireFullDevice, requireFullScope, requireFullSession, requireOwner, requireOwnerSession, requirePower, requireSignedInSession,
} from './require.ts'
export type { OwnerRefusal, RouteCtx } from './require.ts'
export { isSessionScope, scopeBelow, scopeDeniedResponse, sessionScope } from './scope-policy.ts'
export { fileOk, memberAllows, memberDeniedResponse, threadOk } from './member-policy.ts'
export { terminalRefusalResponse, TERMINAL_REFUSAL_TEXT } from './terminal-access.ts'
export { accessSnapshot, queueAccessRefusal } from './queue-access.ts'

// The sign-in file, read directly (for a caller that already holds its folder or the state).
export { authDir, loadAuth, signInMode, terminalOn } from './auth-store.ts'
export type { AuthState } from './auth-store.ts'
export { findPerson, dropPushFor, PERSON_ID_RE, personAgentNamesNow } from './people.ts'
export { ownerHandles, sessionHandle } from './device-requests.ts'
export type { OwnerNoticeSend } from './owner-notice.ts'

// Where a request came from.
export { clientAddress, isDirectLocal } from './caller.ts'
export { isTailnet, normalizeIp } from './peer-access.ts'
export { declaredHosts, isLoopback, isOwnOrigin } from './request-guard.ts'
export { SESSION_COOKIE, sessionTokenOf } from './cookie.ts'
export { RELAY_USER_AGENT, RELAYED_UNLISTED, senderHeader } from './sender.ts'

// This computer's proof, to itself and to other computers.
export { busyDaemon, callBroke, daemonOwner, daemonProof, daemonTlsServing, ensureDaemonKey, NONCE_RE, otherDaemon, readDaemonKey } from './daemon-proof.ts'
export type { DaemonOwner } from './daemon-proof.ts'
export {
  createHostVerifier, createNodeIdentifier, HOST_CALL, hostLabel, hostRoute, isHostCall, localTailnet, sameOwner, tailnetNameAt,
} from './host-credential.ts'
export type { HostVerifier, NodeIdentifier, Tailnet, TailnetNode } from './host-credential.ts'
export { peerUrlFor } from './peer-url.ts'
export { publicDashboardUrl } from './tls-cert.ts'

// Who a letter is from.
export { judgeMailSender, recordRefusedMail, refusedMail, trustComputersAlreadyInUse } from './mail-trust.ts'
export type { MailHistory, MailSender } from './mail-trust.ts'

export * from './view.ts'
