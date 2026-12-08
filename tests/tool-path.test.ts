// A binary has no bin/seeyourai to put Homebrew on PATH, and launchd starts a bot's service
// with /usr/bin:/bin:/usr/sbin:/sbin: tmux was "not found" every time.

import { afterEach, expect, test } from 'bun:test'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withToolPath } from '../src/binary.ts'
import { botPath } from '../src/lib/bot/config.ts'
import { commandExists } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

const launchd = '/usr/bin:/bin:/usr/sbin:/sbin'
const path = process.env.PATH
let dir: string | undefined
afterEach(() => {
  process.env.PATH = path
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('a binary started by a service looks where Homebrew puts tmux; what it was given is kept for doctor', () => {
  const env: Record<string, string | undefined> = { PATH: launchd }
  withToolPath(env)
  const dirs = env.PATH!.split(':')
  expect(dirs).toContain('/opt/homebrew/bin')
  expect(dirs).toContain('/usr/local/bin')
  expect(dirs.indexOf('/opt/homebrew/bin')).toBeLessThan(dirs.indexOf('/usr/bin'))
  expect(env.SEEYOURAI_SHELL_PATH).toBe(launchd)
})

test('the PATH does not grow when made again from itself, and has no empty entry (the folder you are in)', () => {
  const once = botPath(launchd)
  expect(botPath(once)).toBe(once)
  expect(botPath(undefined).split(':')).not.toContain('')
  expect(botPath('/a::/b', '/x:/a').split(':')).toEqual(['/x', '/a', ...botPath(undefined).split(':'), '/b'])
})

test('a program is looked for on PATH as it is now, not as the process started', () => {
  dir = mkdtempSync(join(tmpdir(), 'syai-toolpath-'))
  const tool = 'syai-probe-tool'
  writeFileSync(join(dir, tool), '#!/bin/sh\n')
  chmodSync(join(dir, tool), 0o755)
  expect(commandExists(tool)).toBe(false)
  process.env.PATH = `${dir}:${path}`
  expect(commandExists(tool)).toBe(true)
})
