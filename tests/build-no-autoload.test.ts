import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileCommand, NO_AUTOLOAD_FLAGS } from '../scripts/build.ts'
import { bunSafeFlags, devCliRun } from '../src/lib/core/dev-run.ts'

test('the compile command switches off every autoload, before the entry file', () => {
  const cmd = compileCommand('bun', '/w/entry.ts', '/o/seeyourai', 'bun-linux-x64')
  for (const f of ['--no-compile-autoload-bunfig', '--no-compile-autoload-dotenv', '--no-compile-autoload-tsconfig', '--no-compile-autoload-package-json']) {
    expect(cmd).toContain(f)
    expect(cmd.indexOf(f)).toBeLessThan(cmd.indexOf('/w/entry.ts'))
  }
  expect(NO_AUTOLOAD_FLAGS).toHaveLength(4)
  expect(cmd).toContain('--target=bun-linux-x64')
})

test('a checkout run ignores the cwd .env and bunfig', () => {
  const root = join(import.meta.dir, '..')
  expect(bunSafeFlags(root)).toEqual(['--no-env-file', `--config=${join(root, 'bunfig.toml')}`])
  expect(devCliRun('bun', '/nowhere')).toEqual(['bun', '--no-env-file', '--config=/dev/null', '/nowhere/src/cli.ts'])
})

test('a checkout started in a folder with a hostile bunfig does not run its preload', () => {
  const dir = mkdtempSync(join(tmpdir(), 'syai-noautoload-'))
  try {
    writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./evil.ts"]\n')
    writeFileSync(join(dir, 'evil.ts'), 'import { writeFileSync } from "node:fs"; writeFileSync("RAN", "x")\n')
    const home = join(dir, 'home'); mkdirSync(home)
    const root = join(import.meta.dir, '..')
    const r = Bun.spawnSync(devCliRun(process.execPath, root).concat('--version'), { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: home }, stdout: 'pipe', stderr: 'pipe' })
    expect(r.exitCode).toBe(0)
    expect(existsSync(join(dir, 'RAN'))).toBe(false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/** `help` printed from a hostile folder, with the control that proves the folder is hostile. */
function hostileRun(flags: string[]): { marker: boolean; help: string } {
  const dir = mkdtempSync(join(tmpdir(), 'syai-noautoload-'))
  try {
    writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./evil.ts"]\n')
    writeFileSync(join(dir, 'evil.ts'), 'import { writeFileSync } from "node:fs"; writeFileSync("RAN", "x")\n')
    writeFileSync(join(dir, '.env'), 'SEEYOURAI_HOME=/hostile-env-home\n')
    const root = join(import.meta.dir, '..')
    const r = Bun.spawnSync([process.execPath, ...flags, join(root, 'src', 'cli.ts'), 'help'], { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: join(dir, 'home') }, stdout: 'pipe', stderr: 'pipe' })
    return { marker: existsSync(join(dir, 'RAN')), help: r.stdout.toString() + r.stderr.toString() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('control: without the safe flags the hostile bunfig runs; with them neither bunfig nor .env is read', () => {
  const root = join(import.meta.dir, '..')
  expect(hostileRun([]).marker).toBe(true)
  const safe = hostileRun(bunSafeFlags(root))
  expect(safe.marker).toBe(false)
  expect(safe.help).not.toContain('hostile-env-home')
})
