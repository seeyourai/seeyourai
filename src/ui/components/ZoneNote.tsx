// The one quiet line on a schedule screen whose times are another zone's ("Times are in New York time, the
// computer's clock. You are 5 hours ahead."). Nothing when the zones agree or the computer sent none (ui/schedule-zone.ts).

import { viewerZone, zoneNote } from '../schedule-zone.ts'

export function ZoneNote({ zone, now = Date.now(), className }: { zone?: string | null; now?: number; className?: string }) {
  const text = zoneNote(zone, viewerZone(), now)
  return text ? <div className={className ?? 'text-xs text-faint'} data-testid="zone-note">{text}</div> : null
}
