// Guard: the suite runs with none of the operator's settings. A bot session that runs
// `bun test` on its own checkout exports its home, port and mailbox; tests/preload.ts must
// strip them (and any older install's *HARNESS* names), or a test that forgets to pass a
// home would read or write the operator's real one.
import { describe, expect, test } from 'bun:test'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { defaultHarnessHome } from '../src/lib/core/harness-home.ts'

const realHome = join(homedir(), '.seeyourai')
const SET_BY_PRELOAD = ['SEEYOURAI_APP_PORT', 'SEEYOURAI_FORBIDDEN_MAIL', 'SEEYOURAI_TEST_HOME', 'SEEYOURAI_TEST_SANDBOX']
const ours = (k: string) => k.startsWith('SEEYOURAI_') || k.includes('HARNESS')

describe('test environment', () => {
  test('carries no inherited harness setting, old or new', () => {
    expect(Object.keys(process.env).filter(ours).sort()).toEqual(SET_BY_PRELOAD)
    expect(Object.keys(process.env).filter(k => k.startsWith('BOT_'))).toEqual([])
  })

  test('the default home is the run\'s temp folder, never the real one', () => {
    expect(defaultHarnessHome()).toBe(process.env.SEEYOURAI_TEST_HOME!)
    expect(resolve(defaultHarnessHome()).startsWith(resolve(homedir()) + '/.')).toBe(false)
  })

  test('the real mailbox is on the backstop list', () => {
    expect(JSON.parse(process.env.SEEYOURAI_FORBIDDEN_MAIL!)).toContain(resolve(realHome, 'mail'))
  })

  test('a child process sees the same clean environment', () => {
    const r = Bun.spawnSync(['bun', '-e', 'console.log(JSON.stringify(Object.keys(process.env)))'])
    const keys: string[] = JSON.parse(r.stdout.toString())
    expect(keys.filter(ours).sort()).toEqual(SET_BY_PRELOAD)
  })

  test('the CLI names the temp home, not the real one', () => {
    const r = Bun.spawnSync(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), '--help'])
    const out = r.stdout.toString() + r.stderr.toString()
    expect(out).toContain(join(process.env.SEEYOURAI_TEST_HOME!, 'bots'))
    expect(out).not.toContain(realHome)
  })
})
