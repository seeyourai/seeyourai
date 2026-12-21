// What the settings panel shows about the last "Switch & restart" (served by GET /api/bot/<b>/harness/switch).

export type HarnessSwitchStatus =
  | { status: 'none' }
  | { status: 'starting'; to: string; deadline: number }
  | { status: 'working'; to: string; deadline: number }
  | { status: 'switched-back'; to: string; from: string; reason: string; at: number }

/** The one line for it, or null when there is nothing to say. */
export function switchStatusLine(s: HarnessSwitchStatus | null): string | null {
  if (!s || s.status === 'none') return null
  if (s.status === 'starting') return 'Starting…'
  if (s.status === 'working') return 'Working'
  return `Switched back: ${s.reason}`
}
