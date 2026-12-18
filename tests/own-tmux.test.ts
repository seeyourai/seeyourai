// The helper that stops a run's own tmux servers refuses anything outside the folders the run made.

import { expect, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ownSocket, registerOwnDir, stopOwnServerSync } from './own-tmux.ts'
import { mkdtempSync } from './tmp'

test('refuses a folder this run did not make', () => {
  expect(() => stopOwnServerSync('/tmp/not-ours-demo')).toThrow('was not made by this run')
})

test('refuses a socket outside its own folder, even for a registered folder', () => {
  const dir = mkdtempSync('/tmp/syo-')
  registerOwnDir(dir)
  for (const other of ['/tmp/tmux-0/default', join(dir, '..', 'tmux-0', 'default'), join(dir, 'other'), join(dir, 'tmux-1', 'x', 'default')])
    expect(() => stopOwnServerSync(dir, other)).toThrow('is not the socket inside')
})

test('does nothing when there is no socket, and never follows a link', () => {
  const dir = mkdtempSync('/tmp/syo-')
  expect(stopOwnServerSync(dir)).toBe(false)
  mkdirSync(join(dir, ownSocket(dir).split('/').slice(-2)[0]!))
  symlinkSync('/tmp', ownSocket(dir))
  expect(stopOwnServerSync(dir)).toBe(false)
})

// Real tmux, only ever on sockets inside this test's own folders.
const tmux = (socket: string, ...args: string[]) => Bun.spawnSync(['tmux', '-S', socket, ...args], { stdout: 'ignore', stderr: 'ignore' }).exitCode
const canRun = (() => {
  if (!Bun.which('tmux')) return false
  const dir = mkdtempSync('/tmp/syo-')
  mkdirSync(dirname(ownSocket(dir)), { mode: 0o700 })
  const ok = tmux(ownSocket(dir), 'new-session', '-d', 'cat') === 0
  stopOwnServerSync(dir)
  return ok
})()

test.skipIf(!canRun)('stops its own live server, and leaves another one running', () => {
  const [mine, other] = [mkdtempSync('/tmp/syo-'), mkdtempSync('/tmp/syo-')]
  for (const d of [mine, other]) {
    mkdirSync(dirname(ownSocket(d)), { mode: 0o700 })
    expect(tmux(ownSocket(d), 'new-session', '-d', 'cat')).toBe(0)
  }
  expect(stopOwnServerSync(mine)).toBe(true)
  expect(tmux(ownSocket(mine), 'has-session')).not.toBe(0)
  expect(tmux(ownSocket(other), 'has-session')).toBe(0)
  // A folder whose tmux folder links to the other one's: refused, the other keeps running.
  const linked = mkdtempSync('/tmp/syo-')
  symlinkSync(dirname(ownSocket(other)), dirname(ownSocket(linked)))
  expect(stopOwnServerSync(linked)).toBe(false)
  expect(tmux(ownSocket(other), 'has-session')).toBe(0)
  expect(stopOwnServerSync(other)).toBe(true)
})
