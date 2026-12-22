// A new computer has no agents folder yet. Its every-minute tick still ran, and must say so: Home reads that stamp and
// otherwise warns "Background running has never started" on a computer where nothing is wrong.

import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastTickAt, tickedBy } from '../src/lib/core/clock-stamp.ts'
import { describeBackground } from '../src/service/background-watch.ts'
import { mkdtempSync } from './tmp'

for (const source of ['daemon', 'job'] as const) {
  test(`no agents yet: a tick by the ${source} is recorded, and Home shows no warning`, () => {
    const home = mkdtempSync(join(tmpdir(), 'tick-none-'))
    const env = { ...process.env, SEEYOURAI_HOME: home, SEEYOURAI_TICK_SOURCE: source === 'daemon' ? 'daemon' : '' }
    const r = spawnSync(process.execPath, [join(import.meta.dir, '..', 'src', 'cli.ts'), 'tick'], { env, encoding: 'utf8' })
    expect(r.status).toBe(0)
    expect(tickedBy(home)).toBe(source)
    expect(describeBackground(lastTickAt(home), Date.now()).message).toBeNull()
  })
}
