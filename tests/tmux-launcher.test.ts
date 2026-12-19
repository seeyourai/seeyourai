import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTmuxLauncher, tmuxCompletion, type LauncherTmux } from '../src/lib/jobs/launcher.ts'
import { ANSWERABLE_GRACE_MS, checkStall, classifyPane, stallTick, STALL_GRACE_MS } from '../src/lib/jobs/stall-watchdog.ts'

const TRUST = 'Do you trust the files in this folder?\n Is this a project you created or one you trust?\n ❯ 1. Yes, proceed\n 2. No\n Enter to confirm · Esc to cancel'
const PERM = 'Bash command\n  rm -rf build\nDo you want to proceed?\n ❯ 1. Yes\n   2. No\nEsc to cancel'
const LOGIN = 'Welcome to Claude Code\nSelect login method:\n ❯ 1. Claude account'
const IDLE = '╭────╮\n│ > │\n╰────╯\n  ? for shortcuts'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tmux-launcher-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

function fakeTmux(o: { startOk?: boolean; existing?: string[] } = {}) {
  const calls: Array<{ op: string; session: string; command?: string[]; cwd?: string; envFileSeen?: string }> = []
  const up = new Set(o.existing ?? [])
  const t: LauncherTmux = {
    has: async s => up.has(s),
    start: async (s, x) => {
      const envFile = x.command[x.command.indexOf('-c') + 2]!
      calls.push({ op: 'start', session: s, command: x.command, cwd: x.cwd, envFileSeen: await readFile(envFile, 'utf8').catch(() => undefined) })
      if (o.startOk !== false) up.add(s)
      return o.startOk !== false
    },
    kill: async s => { calls.push({ op: 'kill', session: s }); return up.delete(s) },
  }
  return { t, calls, up }
}

describe('tmux launcher', () => {
  const spec = () => ({ agent: 'helperbot', id: 'i-3f9a0c21', argv: ['claude', '--model', 'x'], cwd: dir, env: { SECRET_VALUE: 'hunter2', HOME: '/home/demo' }, dir })

  test('starts in <agent>--<id> with an empty env, secrets only in the 0600 file', async () => {
    const f = fakeTmux()
    const r = await createTmuxLauncher(f.t).start(spec())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.session).toBe('helperbot--i-3f9a0c21')
    expect(f.calls[0]!.command!.slice(0, 3)).toEqual(['/usr/bin/env', '-i', '/bin/sh'])
    expect(f.calls[0]!.command!.join(' ')).not.toContain('hunter2')
    expect(f.calls[0]!.envFileSeen).toContain("export SECRET_VALUE='hunter2'")
    expect(f.calls[0]!.command!.slice(-3)).toEqual(['claude', '--model', 'x'])
    expect(f.calls[0]!.command).toContain('claude')
    expect(f.calls[0]!.cwd).toBe(dir)
    expect(((await stat(join(dir, 'i-3f9a0c21.env'))).mode & 0o777)).toBe(0o600)
  })

  test('a failed start removes the env file and says so', async () => {
    const f = fakeTmux({ startOk: false })
    const r = await createTmuxLauncher(f.t).start(spec())
    expect(r.ok).toBe(false)
    expect(await stat(join(dir, 'i-3f9a0c21.env')).catch(() => null)).toBeNull()
  })

  test('refuses a bad id, an ambiguous agent name, no program, and a session that exists', async () => {
    const l = createTmuxLauncher(fakeTmux({ existing: ['helperbot--i-3f9a0c21'] }).t)
    expect((await l.start({ ...spec(), id: 'nope' })).ok).toBe(false)
    expect((await l.start({ ...spec(), agent: 'helperbot--i-3f9a0c21' })).ok).toBe(false)
    expect((await l.start({ ...spec(), argv: [] })).ok).toBe(false)
    expect((await l.start(spec())).ok).toBe(false)
  })

  test('stop kills the session', async () => {
    const f = fakeTmux({ existing: ['helperbot--i-3f9a0c21'] })
    expect(await createTmuxLauncher(f.t).stop('helperbot--i-3f9a0c21')).toBe(true)
    expect(f.up.size).toBe(0)
  })
})

describe('tmux completion', () => {
  test('done, end, cancel, session gone; never a wrapper exit; null while it runs', () => {
    expect(tmuxCompletion({ doneCalled: false, sessionUp: true })).toBeNull()
    expect(tmuxCompletion({ doneCalled: true, sessionUp: false })).toEqual({ kind: 'done' })
    expect(tmuxCompletion({ doneCalled: false, endRequested: 'end', sessionUp: true })).toEqual({ kind: 'ended', by: 'end' })
    expect(tmuxCompletion({ doneCalled: false, endRequested: 'cancel', sessionUp: false })).toEqual({ kind: 'ended', by: 'cancel' })
    expect(tmuxCompletion({ doneCalled: false, sessionUp: false })).toEqual({ kind: 'session-gone' })
  })
})

describe('stall watchdog', () => {
  test('classifies screens', () => {
    expect(classifyPane(IDLE)).toBeNull()
    expect(classifyPane(TRUST)).toBe('folder-trust')
    expect(classifyPane(PERM)).toBe('tool-permission')
    expect(classifyPane(LOGIN)).toBe('login')
  })

  test('a wait fails only after the grace period; a login fails at once', () => {
    const a = checkStall(PERM, null, 1000)
    expect(a).toMatchObject({ state: 'waiting', kind: 'tool-permission', since: 1000 })
    // A permission prompt is one the owner can answer from the terminal page: it waits the longer grace.
    const b = checkStall(PERM, a.next, 1000 + ANSWERABLE_GRACE_MS - 1)
    expect(b.state).toBe('waiting')
    const c = checkStall(PERM, b.next, 1000 + ANSWERABLE_GRACE_MS)
    expect(c).toMatchObject({ state: 'fail', reason: 'stalled on tool-permission', since: 1000 })
    // A folder-trust dialog is not: it fails after the short grace.
    const t = checkStall(TRUST, null, 1000)
    expect(checkStall(TRUST, t.next, 1000 + STALL_GRACE_MS - 1).state).toBe('waiting')
    expect(checkStall(TRUST, t.next, 1000 + STALL_GRACE_MS)).toMatchObject({ state: 'fail', reason: 'stalled on folder-trust' })
    expect(checkStall(LOGIN, null, 5)).toMatchObject({ state: 'fail', reason: 'stalled on login' })
  })

  test('a clear screen resets the clock; a different wait restarts it; grace is injectable', () => {
    const a = checkStall(PERM, null, 0)
    expect(checkStall(IDLE, a.next, 30_000)).toEqual({ state: 'running', next: null })
    expect(checkStall(TRUST, a.next, 50_000)).toMatchObject({ state: 'waiting', kind: 'folder-trust', since: 50_000 })
    expect(checkStall(TRUST, null, 0, 10).state).toBe('waiting')
    expect(checkStall(TRUST, { kind: 'folder-trust', since: 0 }, 10, 10).state).toBe('fail')
  })

  test('tick reads the pane through a read-only reader on an injected clock', async () => {
    let t = 0
    const reads: string[] = []
    let pane: string | null = TRUST
    const reader = { capture: async (s: string) => { reads.push(s); return pane } }
    let v = await stallTick(reader, 'helperbot--i-3f9a0c21', null, () => t)
    expect(v.state).toBe('waiting')
    pane = null // cannot be seen: state kept
    t = 90_000
    v = await stallTick(reader, 'helperbot--i-3f9a0c21', v.next, () => t)
    expect(v.state).toBe('waiting')
    pane = TRUST
    v = await stallTick(reader, 'helperbot--i-3f9a0c21', v.next, () => t)
    expect(v).toMatchObject({ state: 'fail', reason: 'stalled on folder-trust' })
    expect(reads).toHaveLength(3)
  })
})
