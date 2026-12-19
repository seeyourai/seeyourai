// One clock for every schedule time on a screen: the computer's, because that is when a schedule fires.
// The server sends that computer's IANA zone with the schedule data (`zone`); these format with it, and
// say which zone only when the viewer's differs. A computer that sends no zone (an older one) gets today's
// behaviour: the viewer's own clock, no note. Pure (Intl only), so tests pass a zone and a clock.
//
// 12 or 24 hour: every other time on the page is formatted in the viewer's own locale style, so the
// server's "09:00" in a repeat line is rewritten to match it (`repeatLine`), and the two agree.

export type Zone = string | null | undefined

/** The viewer's own zone. */
export const viewerZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Whether the viewer's locale writes 12-hour times (what `toLocaleTimeString([])` already does elsewhere). */
export const viewerHour12 = (): boolean => new Intl.DateTimeFormat([], { hour: 'numeric' }).formatToParts(new Date(0)).some(p => p.type === 'dayPeriod')

/** A zone Intl does not know is no zone (then the viewer's clock is used, as before). */
function known(zone: Zone): string | undefined {
  if (!zone) return undefined
  try { new Intl.DateTimeFormat([], { timeZone: zone }); return zone } catch { return undefined }
}

const fmt = (zone: Zone, o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const timeZone = known(zone)
  return new Intl.DateTimeFormat([], timeZone ? { ...o, timeZone } : o)
}

/** "9:00 AM" (or "09:00") in the computer's zone. */
export const clockIn = (iso: string | number, zone: Zone): string => fmt(zone, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** "9:00 AM" or "9:00 AM–5:00 PM" when the run has an end. */
export const clockRangeIn = (iso: string, endIso: string | null | undefined, zone: Zone): string =>
  endIso ? `${clockIn(iso, zone)}–${clockIn(endIso, zone)}` : clockIn(iso, zone)

/** "Fri, Dec 18, 9:00 AM" in the computer's zone. */
export const whenIn = (iso: string | number, zone: Zone): string =>
  fmt(zone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** "Fri, 9:00 AM" in the computer's zone. */
export const runWhenIn = (iso: string | number, zone: Zone): string =>
  fmt(zone, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** The zone's offset from UTC at that moment, in minutes (east is positive), so daylight saving is right for that date. */
export function offsetMinutes(zone: string, atMs: number): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(atMs))
  const n = (t: string) => Number(p.find(x => x.type === t)?.value)
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  return Math.round((asUtc - Math.floor(atMs / 1000) * 1000) / 60_000)
}

/**
 * A Date whose own fields (getHours, getDate ...) read the computer's clock at that moment, for placing a run in a day
 * or week grid. Only for its fields: it is not that moment. No zone: the moment itself, on the viewer's clock.
 */
export function wallDate(iso: string | number, zone: Zone): Date {
  const d = new Date(iso)
  const z = known(zone)
  if (!z || z === viewerZone()) return d
  const w = new Date(d.getTime() + offsetMinutes(z, d.getTime()) * 60_000)
  return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds())
}

/** "New York" from "America/New_York". */
export const zoneCity = (zone: string): string => (zone.split('/').pop() ?? zone).replace(/_/g, ' ')

function span(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  const hs = h ? `${h} hour${h === 1 ? '' : 's'}` : ''
  const ms = m ? `${m} minute${m === 1 ? '' : 's'}` : ''
  return [hs, ms].filter(Boolean).join(' ')
}

/**
 * The one quiet line for a page whose times are another zone's, or null: the zones agree right now, or the computer
 * sent none. `atMs` is "now"; the offset is the one in force then. Never printed per row.
 */
export function zoneNote(computer: Zone, viewer: string, atMs: number): string | null {
  const z = known(computer)
  if (!z || z === viewer) return null
  const diff = offsetMinutes(viewer, atMs) - offsetMinutes(z, atMs)
  if (diff === 0) return null
  return `Times are in ${zoneCity(z)} time, the computer's clock. You are ${span(Math.abs(diff))} ${diff > 0 ? 'ahead' : 'behind'}.`
}

/**
 * The server's repeat line ("Every day at 09:00") with its clock times in the viewer's own style, so it reads like the
 * next-run beside it. Only a bare 24-hour time is touched; one already followed by AM or PM is left alone.
 */
export function repeatLine(human: string, hour12: boolean): string {
  if (!hour12) return human
  return human.replace(/\b([01]\d|2[0-3]):([0-5]\d)\b(?! ?[AP]M)/g, (_m, hh: string, mm: string) => {
    const h = Number(hh)
    return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
  })
}
