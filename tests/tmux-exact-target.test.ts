// A bot named `foo` must never reach the session of a bot named `foobar`, which is
// what a bare `-t foo` does while foo is down. Real tmux, on a socket dir of its own
// (the preload strips $TMUX, which would win over TMUX_TMPDIR).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { rmSync } from 'node:fs'
import { capturePane, hasSession, killSession, newSession, paneInMode, panePids, pasteBlock, sendEnter, sendKey, sendKeysLiteral, sendTerminalKey, sessionCreated } from '../src/lib/system/tmux.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, afterAll, beforeAll } = needs('tmux')

const hasTmux = Bun.which('tmux') !== null
const sockDir = mkdtempSync('/tmp/bht-x-')
const before = process.env.TMUX_TMPDIR
beforeAll(async () => {
  if (process.env.TMUX) throw new Error('not isolated from the live tmux server')
  process.env.TMUX_TMPDIR = sockDir
  if (hasTmux) expect(await newSession('foobar', { cwd: '/', command: ['cat'] })).toBe(true)
})
afterAll(async () => {
  await killTestServer(sockDir)
  rmSync(sockDir, { recursive: true, force: true })
  if (before === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = before
})

// A screen says nothing when it changes, so this looks every 50ms (at most 2.5s): for a
// condition, never for a fixed time.
const until = async (ok: () => Promise<boolean>) => {
  for (let i = 0; i < 50 && !(await ok()); i++) await Bun.sleep(50)
}

test.if(hasTmux)('every call reaches the exact session', async () => {
  await sendKeysLiteral('foobar', 'typed')
  await sendEnter('foobar')
  await pasteBlock('foobar', 'pasted')
  await until(async () => /typed[^]*pasted/.test((await capturePane('foobar')) ?? ''))
  expect(await capturePane('foobar')).toMatch(/typed[^]*pasted/)
  expect(await panePids('foobar')).toHaveLength(1)
  expect(await sessionCreated('foobar')).not.toBeNull()
})

test.if(hasTmux)('a pane id is used as it is, and only when it is given as one', async () => {
  const id = (await execCapture(['tmux', 'list-panes', '-t', '=foobar:', '-F', '#{pane_id}'])).stdout
  expect(await pasteBlock({ pane: id }, 'by-pane-id')).toBe(true)
  expect(await sendEnter({ pane: id })).toBe(true)
  await until(async () => ((await capturePane({ pane: id })) ?? '').includes('by-pane-id'))
  expect(await capturePane('foobar')).toContain('by-pane-id')
  expect(await paneInMode({ pane: id })).toBe('0')
  expect(await paneInMode('foobar')).toBe('0')
  // As a name it is a session called "%0", which there is none of.
  expect(await capturePane(id)).toBeNull()
  expect(await paneInMode(id)).toBeNull()
  expect(await pasteBlock(id, 'WRONG')).toBe(false)
})

test.if(hasTmux)('no call reaches a session the name is only a prefix of', async () => {
  expect(await hasSession('foo')).toBe(false)
  expect(await capturePane('foo')).toBeNull()
  expect(await panePids('foo')).toEqual([])
  expect(await sessionCreated('foo')).toBeNull()
  await sendKeysLiteral('foo', 'WRONG')
  await sendKey('foo', 'Enter')
  await sendEnter('foo')
  expect(await pasteBlock('foo', 'WRONG')).toBe(false)
  expect(await paneInMode('foo')).toBeNull()
  // A line sent to foobar after them all: once it shows, anything of theirs that reached it would show too.
  await sendKeysLiteral('foobar', 'after-them')
  await sendEnter('foobar')
  await until(async () => ((await capturePane('foobar')) ?? '').includes('after-them'))
  expect(await capturePane('foobar')).toContain('after-them')
  expect(await capturePane('foobar')).not.toContain('WRONG')
  expect(await killSession('foo')).toBe(false)
  expect(await hasSession('foobar')).toBe(true)
})

test.if(hasTmux)('a Terminal-page key reaches the exact session', async () => {
  expect(await sendTerminalKey('foobar', 'Space')).toBe(true)
  expect(await sendTerminalKey('foobar', 'Esc')).toBe(true)
  expect(await sendTerminalKey('nobar', 'Enter')).toBe(false)
})
