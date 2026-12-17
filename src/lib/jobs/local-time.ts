// One way to print a moment for a person: local time with its zone (`seeyourai job status`, `instance show`).

/** The time with its zone, e.g. "2026-12-12 14:05 EST". */
export function localTime(ms: number, tz?: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { ...(tz ? { timeZone: tz } : {}), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).formatToParts(new Date(ms))
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')} ${g('timeZoneName')}`
}
