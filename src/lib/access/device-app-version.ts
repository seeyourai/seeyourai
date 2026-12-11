// What an approved device says it runs: its app's version, once per page load. The owner reads it on the
// Access page. Pure functions over the auth state; the route (commands/device-routes) only wires them.
//
// - A label, never an access input: nothing reads it to let anyone in or to pick a scope.
// - Only the caller's OWN device record is written: it is found from the caller's session, never from an id they send.
// - Strict: a short safe string, a fixed set of kinds. Anything else is refused, not trimmed.
// - Quiet: a report that changes nothing, seen again within an hour, writes nothing.
// - NOT part of the chat message's attributes: that would cost tokens on every message.

import { deviceOf } from './devices.ts'
import { APP_REPORT_REFRESH_MS, type AppReport } from './app-version-shape.ts'
import { updateAuth, type AuthState } from './auth-store.ts'

export { APP_REPORT_REFRESH_MS, APP_VERSION_RE, APP_KINDS, parseAppReport, type AppKind, type AppReport } from './app-version-shape.ts'

export type AppReportResult = { kind: 'saved' } | { kind: 'unchanged' } | { kind: 'refused' }

/**
 * The state with this session's device told about its app, and what happened. The session is looked up by its
 * key (the digest the gate made): an approved device's session with a record still there, nothing else.
 */
export function applyAppReport(s: AuthState, sessionKey: string | undefined, r: AppReport, now: number): { state: AuthState; result: AppReportResult } {
  const rec = sessionKey && Object.hasOwn(s.sessions, sessionKey) ? s.sessions[sessionKey] : undefined
  if (!rec || rec.kind !== 'device' || rec.expiresAt <= now) return { state: s, result: { kind: 'refused' } }
  const dev = deviceOf(s, rec)
  if (!dev) return { state: s, result: { kind: 'refused' } }
  const same = dev.appVersion === r.version && dev.appKind === r.kind
  if (same && typeof dev.seenAt === 'number' && now - dev.seenAt < APP_REPORT_REFRESH_MS) return { state: s, result: { kind: 'unchanged' } }
  return {
    state: { ...s, devices: { ...s.devices, [dev.id]: { ...dev, appVersion: r.version, appKind: r.kind, seenAt: now } } },
    result: { kind: 'saved' },
  }
}

/** Save a device's report. 'refused' = the session is not an approved device's. */
export async function reportAppVersion(dir: string, sessionKey: string | undefined, r: AppReport, now = Date.now()): Promise<AppReportResult> {
  let result: AppReportResult = { kind: 'refused' }
  await updateAuth(dir, s => {
    const out = applyAppReport(s, sessionKey, r, now)
    result = out.result
    return out.result.kind === 'saved' ? out.state : null
  })
  return result
}
