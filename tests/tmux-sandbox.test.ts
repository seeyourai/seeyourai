// The helpers that let a test wait on a tmux pane instead of the clock.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/system/proc.ts'
import { killTestServer, paneSignal, signalWritten, testSocket, untilWritten } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, afterEach, beforeEach } = needs('tmux')

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'syai-tmuxsb-'))
})
afterEach(() => killTestServer(process.env.TMUX_TMPDIR))

const tmux = (...args: string[]) => execCapture(['tmux', ...args])

test('untilWritten: a line is seen when its signal and the one before it both come before the wait', async () => {
  await tmux('new-session', '-d', '-s', 'signals', 'cat')
  const file = join(dir, 'said')
  const write = (line: string) => {
    appendFileSync(file, `${line}\n`)
    expect(Bun.spawnSync(['sh', '-c', signalWritten(file, 'said')]).exitCode).toBe(0)
  }
  write('one') // signalled, and nobody waits yet
  let looks = 0
  // Line two comes after the first look and before the wait: the way a pane that types fast meets a slow test.
  const text = await untilWritten(file, 'said', t => {
    if (looks++ === 0) write('two')
    return t.includes('two')
  })
  expect(text).toBe('one\ntwo\n')
})

test('killTestServer: the next session starts at once, while the old server is still on its way out', async () => {
  const hold = join(dir, 'hold')
  expect((await execCapture(['mkfifo', hold])).code).toBe(0)
  await tmux('new-session', '-d', '-s', 'old', 'cat')
  // A command the server waits for before it can go, which says when it runs.
  const held = Bun.spawn(['tmux', 'run-shell', `tmux -S '${testSocket(process.env.TMUX_TMPDIR!)}' wait-for -S holding; read x < '${hold}'`], { stdout: 'ignore', stderr: 'ignore' })
  await paneSignal('holding')

  await killTestServer(process.env.TMUX_TMPDIR)
  const made = await tmux('new-session', '-d', '-s', 'new', 'cat')

  await Bun.spawn(['sh', '-c', `echo go > '${hold}'`]).exited // the old one may go now
  await held.exited
  expect(made.stderr).toBe('')
  expect(made.code).toBe(0)
  expect((await tmux('has-session', '-t', '=new')).code).toBe(0)
})
