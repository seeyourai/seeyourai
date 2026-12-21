// Which clock an alert is written in, and when alerts are held for the night.

/** Which clock alerts are written in, and when they are held. */
export interface AlertClock {
  /** IANA zone, e.g. "Europe/Berlin". */
  timeZone: string
  /** Minutes after local midnight. Start is inclusive, end exclusive; equal = never quiet. */
  quietStartMin: number
  quietEndMin: number
}

const DEFAULT_QUIET: readonly [number, number] = [22 * 60, 7 * 60]

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** "22:00-07:00" -> minutes; "off" -> never quiet; anything else -> null. */
function parseQuietHours(v: string): readonly [number, number] | null {
  if (['off', 'none', '0', 'false', 'no'].includes(v.toLowerCase())) return [0, 0]
  const m = /^([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-3]):([0-5]\d)$/.exec(v)
  if (!m) return null
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])]
}

/** The alert clock from a bot's env: ALERT_TIMEZONE (IANA, default the host's) and
 *  ALERT_QUIET_HOURS ("22:00-07:00", the default, or "off"). A bad value falls back to its
 *  default: a typo must not silence or crash the alerts. */
export function alertClock(raw: Record<string, string | undefined> = {}): AlertClock {
  const tz = (raw.ALERT_TIMEZONE ?? '').trim()
  const timeZone = tz && validZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone
  const [quietStartMin, quietEndMin] = parseQuietHours((raw.ALERT_QUIET_HOURS ?? '').trim()) ?? DEFAULT_QUIET
  return { timeZone, quietStartMin, quietEndMin }
}

function localParts(d: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)
  const out: Record<string, string> = {}
  for (const p of parts) out[p.type] = p.value
  return out
}

export function isQuietHours(now: Date, clock: AlertClock = alertClock()): boolean {
  const p = localParts(now, clock.timeZone)
  const m = Number(p.hour) * 60 + Number(p.minute)
  const { quietStartMin: s, quietEndMin: e } = clock
  if (s === e) return false
  return s < e ? m >= s && m < e : m >= s || m < e // the second form wraps past midnight
}

/** "Sun 1/11 10:20am MT" on the alert clock. Unparseable input keeps its text. */
export function formatLocal(iso: string, clock: AlertClock = alertClock()): string {
  const d = new Date(iso)
  const label = zoneLabel(Number.isNaN(d.getTime()) ? new Date() : d, clock.timeZone)
  if (Number.isNaN(d.getTime())) return `${iso} ${label}`
  const p = localParts(d, clock.timeZone)
  const h24 = Number(p.hour)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${p.weekday} ${p.month}/${p.day} ${h12}:${p.minute}${h24 < 12 ? 'am' : 'pm'} ${label}`
}

/** Short zone name, e.g. "MT". */
function zoneLabel(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' }).formatToParts(d)
  return parts.find(p => p.type === 'timeZoneName')?.value ?? timeZone
}
