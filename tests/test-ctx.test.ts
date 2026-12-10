// The test context fixture: each one gets its own empty folder, so a line left in a log by an
// earlier context (or an earlier run) can never satisfy an assertion in a new one.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeLogger } from '../src/lib/core/log.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

describe('makeTestCtx', () => {
  test('two contexts with the same name do not share a folder', () => {
    const a = makeTestCtx('same')
    const b = makeTestCtx('same')
    expect(a.stateDir).not.toBe(b.stateDir)
    expect(a.botDir).not.toBe(b.botDir)
  })

  test('a stale log line in a previous context cannot satisfy a new one', async () => {
    const old = makeTestCtx('stale')
    mkdirSync(old.stateDir, { recursive: true })
    await makeLogger(join(old.stateDir, 'test.log'))('STALE-MARKER from an earlier run')
    expect(readFileSync(join(old.stateDir, 'test.log'), 'utf8')).toContain('STALE-MARKER')

    const fresh = makeTestCtx('stale')
    const path = join(fresh.stateDir, 'test.log')
    expect(existsSync(path)).toBe(false)
    mkdirSync(fresh.stateDir, { recursive: true })
    await makeLogger(path)('only this test wrote this')
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('only this test wrote this')
    expect(text).not.toContain('STALE-MARKER')
  })
})
