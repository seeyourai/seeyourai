// The shape of an app-version report (see device-app-version.ts). No server imports: the page uses it too.

export const APP_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
export const APP_KINDS = ['android-app', 'web'] as const
export type AppKind = (typeof APP_KINDS)[number]
/** Same value again inside this long: nothing is written. */
export const APP_REPORT_REFRESH_MS = 60 * 60 * 1000

export type AppReport = { version: string; kind: AppKind }

/** The report in a request body, or null when it is not exactly a safe version and a known kind. */
export function parseAppReport(body: unknown): AppReport | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const { version, kind } = body as { version?: unknown; kind?: unknown }
  if (typeof version !== 'string' || !APP_VERSION_RE.test(version)) return null
  if (typeof kind !== 'string' || !(APP_KINDS as readonly string[]).includes(kind)) return null
  return { version, kind: kind as AppKind }
}

