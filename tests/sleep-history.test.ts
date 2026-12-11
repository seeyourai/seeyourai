import { expect, test } from 'bun:test'
import { sleepOverlapMs } from '../src/lib/system/sleep-history.ts'

const minute = 60_000
const start = Date.parse('2026-01-01T08:00:00-0500')

test('pmset sleep intervals are clipped to the gap and exclude time in DarkWake', () => {
  const log = `2026-01-01 07:59:00 -0500 Sleep          Entering Sleep state due to 'Clamshell Sleep'
2026-01-01 08:05:00 -0500 Wake Requests  wakeAt=2026-01-01 08:10:00
2026-01-01 08:10:00 -0500 DarkWake       DarkWake from Normal Sleep
2026-01-01 08:12:00 -0500 Sleep          Entering Sleep state due to 'Maintenance Sleep'
2026-01-01 08:22:00 -0500 Wake           Wake from Normal Sleep`
  expect(sleepOverlapMs(log, 'pmset', start, start + 20 * minute)).toBe(18 * minute)
})

test('pmset ignores blocked sleep, shutdowns, and incomplete sleep pairs', () => {
  const log = `2026-01-01 08:01:00 -0500 Sleep          Entering DarkWake state due to 'Clamshell Sleep'
2026-01-01 08:15:00 -0500 Wake           DarkWake to FullWake from Normal Sleep
2026-01-01 08:16:00 -0500 Sleep          Entering Sleep state due to 'Clamshell Sleep'
2026-01-01 08:17:00 -0500 ShutdownCause  SMC shutdown cause
2026-01-01 08:40:00 -0500 Wake           Wake from Normal Sleep
2026-01-01 08:42:00 -0500 Sleep          Entering Sleep state due to 'Clamshell Sleep'`
  expect(sleepOverlapMs(log, 'pmset', start, start + 60 * minute)).toBe(0)
})

test('journalctl pairs systemd sleep events using their microsecond timestamps', () => {
  const sleep = '6bbd95ee977941e497c48be27c254128'
  const wake = '8811e6df2a8e40f58a94cea26f8ebf14'
  const entry = (id: string, offsetMin: number) => JSON.stringify({
    MESSAGE_ID: id,
    __REALTIME_TIMESTAMP: String((start + offsetMin * minute) * 1000),
  })
  const log = [entry(wake, 0), entry(sleep, 2), entry(wake, 18), entry(sleep, 19)].join('\n')
  expect(sleepOverlapMs(log, 'journal', start, start + 20 * minute)).toBe(16 * minute)
})
