// The suite must not write to the operator's ~/.seeyourai, nor start their dashboard.
import { afterEach, describe, expect, test } from 'bun:test'
import { homedir, tmpdir } from 'node:os'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { defaultClaudeProjects, defaultHarnessHome, underTestRunner } from '../src/lib/core/harness-home.ts'
import { mkdtempSync } from './tmp'

const real = join(homedir(), '.seeyourai')
const saved = { ...process.env }
afterEach(() => {
  for (const k of ['SEEYOURAI_TEST_SANDBOX', 'SEEYOURAI_TEST_HOME']) process.env[k] = saved[k]
})

describe('defaultHarnessHome', () => {
  test('in the suite it is a temp folder, for every caller that was given no home', () => {
    expect(defaultHarnessHome()).not.toBe(real)
    expect(authDir()).toBe(join(defaultHarnessHome(), 'auth'))
  })
  test('in the suite without that folder it throws', () => {
    delete process.env.SEEYOURAI_TEST_HOME
    expect(() => defaultHarnessHome()).toThrow('SEEYOURAI_TEST_HOME')
  })
  test('outside the suite it is ~/.seeyourai, whatever SEEYOURAI_TEST_HOME says', () => {
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect(defaultHarnessHome(false)).toBe(real)
  })
  test('under the test runner without the sandbox (preload did not load) it refuses the real home', () => {
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect(() => defaultHarnessHome()).toThrow('run `bun test` from the repository root')
    expect(() => defaultHarnessHome(true)).toThrow('tests must not use the real home')
    expect(() => defaultClaudeProjects()).toThrow('tests must not use the real home')
  })
  test('with the sandbox on, the temp home is returned and nothing throws', () => {
    expect(defaultHarnessHome(true)).toBe(process.env.SEEYOURAI_TEST_HOME!)
  })
  test('underTestRunner: a test file is the runner, a binary entry is not', () => {
    expect(underTestRunner('/x/tests/a.test.ts')).toBe(true)
    expect(underTestRunner('/x/src/cli.ts')).toBe(false)
    expect(underTestRunner('/$bunfs/root/seeyourai')).toBe(false)
    expect(underTestRunner()).toBe(true)
  })
})

// A stand-in service manager on PATH notes every call: a CLI verb that heals the
// daemon would call it (nothing answers on the port below).
test('a CLI child never reaches the service manager', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bhh-cli-'))
  try {
    const calls = join(dir, 'calls')
    for (const c of ['launchctl', 'systemctl']) await Bun.write(join(dir, c), `#!/bin/sh\necho ${c} >> '${calls}'\nexit 1\n`)
    Bun.spawnSync(['chmod', '+x', join(dir, 'launchctl'), join(dir, 'systemctl')])
    // An installed unit: a CLI that did try to heal would ask for it, and not spawn a daemon itself.
    for (const u of ['ai.seeyour.daemon.plist', 'seeyourai-daemon.service']) await Bun.write(join(dir, u), '')
    const r = Bun.spawnSync(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'list'], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOME: dir, SEEYOURAI_HOME: dir, SEEYOURAI_PORT: '1', SEEYOURAI_LAUNCHAGENTS: dir, SEEYOURAI_SYSTEMD_USER: dir },
    })
    expect(r.exitCode).toBe(0)
    expect(await Bun.file(calls).exists()).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
