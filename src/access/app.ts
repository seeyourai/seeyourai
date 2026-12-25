// The running parts of access: the sign-in and device routes, the checks the daemon runs on every request, and the
// `seeyourai auth`, `people` and `tls` commands. Only the program that puts the pieces together imports this
// (tests/layers.test.ts); everything else uses ./index.ts.

export { accessRoutes } from './access-routes.ts'
export { authRoutes } from './auth-routes.ts'
export { createDeviceRequestStore, createSeenTracker, sanitizeOwnerName } from './device-requests.ts'
export type { SeenTracker } from './device-requests.ts'
export { createPollLimiter, deviceRoutes } from './device-routes.ts'
export { deviceKeyRoutes } from './device-key-routes.ts'
export { loginPage } from './login-page.ts'
export { isNearCaller } from './near-caller.ts'
export { someoneCanApprove } from './device-requests.ts'
export { memberRoutes } from './member-routes.ts'
export { peopleRoutes } from './people-routes.ts'
export { withFrameGuard } from './frame-guard.ts'
export { safeNext } from './safe-next.ts'

// What the daemon asks of every request.
export { createGate } from './gate.ts'
export type { Admitted } from './gate.ts'
export { createRequestGuard, forwardedHttps } from './request-guard.ts'
export { createThrottle } from './throttle.ts'
export type { Throttle } from './throttle.ts'
export { createPinGuard } from './pin-guard.ts'
export type { PinGuard } from './pin-guard.ts'
export { createPasswordGuard } from './password-guard.ts'
export type { PasswordGuard } from './password-guard.ts'
export { parseTrustedCidrs, peerAccessFromEnv } from './peer-access.ts'
export type { PeerAccessOpts } from './peer-access.ts'
export { loginOnlyFromEnv } from './login-only.ts'
export type { LoginOnlyOpts } from './login-only.ts'
export { checkHttpsOnly } from './https-only.ts'
export { checkShortSignIn } from './short-signin.ts'
export { loopbackRisks } from './loopback-risks.ts'
export { notifierFromEnv } from './device-notifier.ts'
export type { DeviceNotifier } from './device-notifier.ts'
export { drainOwnerNotices } from './owner-notice.ts'
export { ALARM_WHEN_DAYS_LEFT, ensureCert, provisionSelfSigned, RENEW_WHEN_DAYS_LEFT, renewalLogLine } from './tls-cert.ts'
export { createTlsListener, TLS_WATCH_MS } from './tls-listener.ts'
export type { TlsListener } from './tls-listener.ts'
export { askFirstPin, needsFirstPin } from './first-pin.ts'
export { ignoredWideningNote, resetNote, settleAccessProfile } from './access-profile.ts'
export type { AccessProfile } from './auth-store.ts'
export { anySession, checkSession, markEnforced, syncProfileMarker } from './auth-store.ts'

// The commands.
export {
  authBrowser, authDeviceDecide, authDeviceRevoke, authDevices, authEnroll, authHosts, authHttpsOnly, authLogoutAll, authOwner, authPin, authProfile,
  authRecovery, authRemoteSignIn, authRemove, authRequire, authSetPassword, authShortSignIn, authStatus, authTerminal, ownerAtTerminal,
} from './auth-cli.ts'
export type { OwnerTerminal } from './auth-cli.ts'
export { peopleAdd, peopleAgents, peopleList, peopleMe, peopleRemove, peopleRename, peopleTrust } from './people-cli.ts'
export type { Said } from './people-cli.ts'
export { tlsSetup, tlsStatus } from './tls-cli.ts'
export { createTlsSetupCheck, type TlsSetupCheck } from './tls-setup-check.ts'
export { agentAbove, touchIdApprove, touchIdAvailable } from './touch-id.ts'
