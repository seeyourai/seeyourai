// The released program is one compiled file (scripts/build.ts). The bundler can order files that import each other so that the
// result does not even start, while every test that runs from source passes (12-2026: "Cannot use 'await' as an identifier").
// So: build it as a release does, and start a few commands (tests/acceptance/binary.sh goes on to a whole agent and the dashboard).

import { beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp.ts'

const ROOT = join(import.meta.dir, '..')
const dir = mkdtempSync(join(tmpdir(), 'syai-binary-'))
const bin = join(dir, 'seeyourai')

beforeAll(() => {
  const r = Bun.spawnSync([process.execPath, 'scripts/build.ts', '--outfile', bin, '--version', '2030.1.1'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
  expect([r.exitCode, r.exitCode === 0 ? '' : r.stderr.toString()]).toEqual([0, ''])
}, 120_000)

const run = (...args: string[]) => {
  const env = { PATH: process.env.PATH ?? '', HOME: dir, SEEYOURAI_HOME: join(dir, 'home'), SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_PORT: '1' }
  const r = Bun.spawnSync([bin, ...args], { cwd: dir, env, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 })
  return { code: r.exitCode, out: r.stdout.toString(), all: r.stdout.toString() + r.stderr.toString() }
}

test('the binary starts and says its version', () => {
  expect(run('--version')).toMatchObject({ code: 0, out: 'seeyourai 2030.1.1\n' })
}, 60_000)

test.each([
  ['the help', ['--help', 'all'], 'seeyourai agent'],
  ['the board', ['board', 'list'], 'which agent?'],
  ['a channel server', ['internal', 'channel', 'nope'], 'usage: seeyourai internal channel'],
])('%s loads in it', (_name, args, says) => {
  const r = run(...args)
  expect(r.all).toContain(says)
  expect(r.all).not.toMatch(/SyntaxError|ReferenceError|TypeError|Cannot find module|before initialization/)
}, 60_000)
