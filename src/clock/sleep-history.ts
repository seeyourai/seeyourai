import { execCapture } from '../lib/core/proc.ts'

// systemd-sleep emits these journal message IDs immediately around suspend.
const SLEEP_START = '6bbd95ee977941e497c48be27c254128'
const SLEEP_STOP = '8811e6df2a8e40f58a94cea26f8ebf14'
const PMSET_LINE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{4})\s+(.*)$/

type SleepEvent = { at: number; kind: 'sleep' | 'wake' | 'reset' }

function pmsetEvent(line: string): SleepEvent | undefined {
  const match = PMSET_LINE.exec(line)
  if (!match) return
  const [, date, time, offset, event = ''] = match
  const at = Date.parse(`${date}T${time}${offset}`)
  if (!Number.isFinite(at)) return
  if (/^Sleep\s+Entering Sleep state\b/.test(event)) return { at, kind: 'sleep' }
  if (/^(?:Wake|DarkWake)\s+(?:Wake from|DarkWake from|DarkWake to FullWake)\b/.test(event)) {
    return { at, kind: 'wake' }
  }
  if (/^ShutdownCause\b/.test(event)) return { at, kind: 'reset' }
}

function journalEvent(line: string): SleepEvent | undefined {
  if (!line.trim()) return
  const entry = JSON.parse(line)
  const timestamp = entry?.__REALTIME_TIMESTAMP
  if (typeof timestamp !== 'string' || !/^\d+$/.test(timestamp)) return
  const at = Number(timestamp) / 1000 // journal timestamps are in microseconds
  if (!Number.isFinite(at)) return
  if (entry.MESSAGE_ID === SLEEP_START) return { at, kind: 'sleep' }
  if (entry.MESSAGE_ID === SLEEP_STOP) return { at, kind: 'wake' }
}

/** Count paired sleep intervals, clipped to the tick gap. Ignore incomplete intervals. */
export function sleepOverlapMs(log: string, source: 'pmset' | 'journal', from: number, to: number): number {
  const parse = source === 'pmset' ? pmsetEvent : journalEvent
  let started: number | undefined
  let total = 0
  for (const line of log.split('\n')) {
    const event = parse(line)
    if (!event) continue
    if (event.kind === 'sleep') {
      started = event.at
    } else {
      if (event.kind === 'wake' && started !== undefined) {
        total += Math.max(0, Math.min(to, event.at) - Math.max(from, started))
      }
      started = undefined
    }
  }
  return total
}

/** Milliseconds of sleep during a gap, or null when sleep history is unavailable. */
export async function detectSleepMs(from: number, to: number): Promise<number | null> {
  const timeoutMs = 5_000
  if (process.platform === 'darwin') {
    const result = await execCapture(['/usr/bin/pmset', '-g', 'log'], { timeoutMs })
    return result.code === 0 ? sleepOverlapMs(result.stdout, 'pmset', from, to) : null
  }
  if (process.platform === 'linux') {
    // Limit the journal to the current boot and the gap. A tick cannot stamp while suspended.
    const result = await execCapture([
      'journalctl', '--boot', '--no-pager', '--output=json', '--output-fields=MESSAGE_ID',
      '--since', `@${Math.floor(from / 1000)}`, '--until', `@${Math.ceil(to / 1000)}`,
      '_UID=0', `MESSAGE_ID=${SLEEP_START}`, `MESSAGE_ID=${SLEEP_STOP}`,
    ], { timeoutMs })
    return result.code === 0 ? sleepOverlapMs(result.stdout, 'journal', from, to) : null
  }
  return null
}
