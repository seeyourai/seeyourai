// "Show call speed" (ui/call-speed-setting.ts): hidden by default, shown when this device turns it
// on, and the timings are kept either way (the log never reads the setting).

import { describe, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { CALL_SPEED_KEY, readCallSpeedSetting, writeCallSpeedSetting } from '../src/ui/call-speed-setting.ts'
import { appendSpeed, readSpeeds, speedFile } from '../src/lib/voice/call-speed-log.ts'
import { mkdtempSync } from './tmp'

describe('Show call speed', () => {
  test('hidden by default, and for any stored value but 1', () => {
    const kv = memoryKV()
    expect(readCallSpeedSetting(kv)).toBe(false)
    kv.set(CALL_SPEED_KEY, 'true')
    expect(readCallSpeedSetting(kv)).toBe(false)
  })
  test('shown once turned on, hidden again once turned off', () => {
    const kv = memoryKV()
    writeCallSpeedSetting(kv, true)
    expect(kv.get(CALL_SPEED_KEY)).toBe('1')
    expect(readCallSpeedSetting(kv)).toBe(true)
    writeCallSpeedSetting(kv, false)
    expect(readCallSpeedSetting(kv)).toBe(false)
  })
  test('the timings are recorded whether or not it is shown', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sya-speed-'))
    try {
      const file = speedFile(home, 'helperbot')
      const rec = { totalMs: 2000, heardMs: 2900, stages: { endpoint: 900, transcribe: 300, queued: 0, reply: 900, voice: 500, play: 300 }, replyId: 'r1', surface: 'browser' } as never
      await appendSpeed(file, rec, { ts: '2026-12-01T00:00:00Z', v: '2026.12.1' })
      expect((await readSpeeds(file)).map(r => r.replyId)).toEqual(['r1'])
    } finally { rmSync(home, { recursive: true, force: true }) }
  })
})
