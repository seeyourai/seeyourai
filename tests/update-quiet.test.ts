// What `seeyourai update` says about channels afterwards: nothing unless the version changed, and then only
// what the owner must act on (update/after.ts, channels/check.ts). Claude Code is never run.

import { expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterUpdateText, classifyProbe, type ProbeRun } from '../src/channels/check.ts'
import { notSetUpScreen } from '../src/screen/index.ts'
import { migrateAfterUpdate } from '../src/update/after.ts'
import { CLAUDE_CODE_SCREENS as S } from './fixtures/claude-code-screens.ts'
import { mkdtemp } from './tmp.ts'

/** A stand-in for seeyourai that writes down what it was asked, and whether it was told an update is running. */
async function fake(exit = 0) {
  const dir = await mkdtemp('/tmp/sya-after-')
  const bin = join(dir, 'seeyourai')
  writeFileSync(bin, `#!/bin/sh\necho "$* after=\${SEEYOURAI_AFTER_UPDATE:-}" >> '${join(dir, 'calls')}'\nexit ${exit}\n`)
  chmodSync(bin, 0o755)
  return { bin, calls: () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []) }
}
const env = { PATH: process.env.PATH }

test('nothing updated: the migrations run, Claude Code is not asked', async () => {
  const f = await fake()
  const said: string[] = []
  expect(await migrateAfterUpdate([f.bin], { checkDelivery: false, out: l => said.push(l), env })).toBe(0)
  expect(f.calls()).toEqual(['migrate after='])
  expect(said).toEqual([])
})

test('after a change the check runs, told that it follows an update', async () => {
  const f = await fake()
  await migrateAfterUpdate([f.bin], { checkDelivery: true, out: () => {}, env })
  expect(f.calls()).toEqual(['migrate after=', 'delivery check after=1'])
})

test('migrations that fail stop there, with their code', async () => {
  const f = await fake(3)
  const said: string[] = []
  expect(await migrateAfterUpdate([f.bin], { checkDelivery: true, out: l => said.push(l), env })).toBe(3)
  expect(f.calls()).toEqual(['migrate after='])
  expect(said[0]).toContain('migrations did not finish')
})

const at = '2026-12-10T12:00:00.000Z'
const line = (debug: string) => JSON.stringify({ debug })
const said = (run: ProbeRun) => afterUpdateText(classifyProbe(run, { at }), Date.parse(at))

test('after an update only channels off and a missing program are said', () => {
  expect(said({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] })).toBe('Claude Code channels: Turned off by your organization, checked just now')
  expect(said({ kind: 'tmux-missing', install: 'get tmux' })).toContain('get tmux')
  expect(said({ kind: 'claude-missing', install: 'get claude' })).toContain('get claude')
  for (const run of [
    { kind: 'lines', lines: [line('Channel notifications registered')] },
    { kind: 'lines', lines: [] },
    { kind: 'timeout' },
    { kind: 'not-set-up' },
    { kind: 'crashed', detail: 'boom' },
  ] satisfies ProbeRun[]) expect(said(run)).toBeNull()
})

test('a Claude Code not set up yet is said plainly, and is unknown, never off', () => {
  expect(classifyProbe({ kind: 'not-set-up' }, { at })).toMatchObject({ state: 'unknown', detail: 'Claude Code has not been set up here yet: run claude once' })
})

test('the first-time setup screens are told apart from the dialogs the check answers', () => {
  expect(notSetUpScreen(S.theme)).toBe(true)
  expect(notSetUpScreen(S.login)).toBe(true)
  expect(notSetUpScreen(' Security notes:\n\n  1. Claude can make mistakes.\n\n Press Enter to continue…')).toBe(true)
  for (const name of ['trust', 'devChannels', 'idle', 'notLoggedIn'] as const) expect([name, notSetUpScreen(S[name])]).toEqual([name, false])
  expect(notSetUpScreen('')).toBe(false)
})

/** The real `delivery check` command on a PATH with no claude: the one answer that needs nothing installed. */
async function deliveryCheck(extra: Record<string, string>) {
  const home = await mkdtemp('/tmp/sya-after-')
  mkdirSync(join(home, 'bin'))
  mkdirSync(join(home, '.seeyourai'))
  symlinkSync(process.execPath, join(home, 'bin', 'bun'))
  const p = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'delivery', 'check'], {
    env: { PATH: join(home, 'bin'), HOME: home, SEEYOURAI_HOME: join(home, '.seeyourai'), ...extra }, stdout: 'pipe', stderr: 'pipe',
  })
  const out = await new Response(p.stdout).text()
  expect(await p.exited).toBe(0)
  return out
}

test('delivery check: a person sees everything; after an update there is no "Asking" line', async () => {
  const byHand = await deliveryCheck({})
  expect(byHand).toContain('Asking Claude Code')
  expect(byHand).toContain('Could not tell')
  const afterUpdate = await deliveryCheck({ SEEYOURAI_AFTER_UPDATE: '1' })
  expect(afterUpdate).toContain('Claude Code was not found')
  expect(afterUpdate).not.toContain('Asking')
  expect(afterUpdate).not.toContain('Could not tell')
}, 30_000)
