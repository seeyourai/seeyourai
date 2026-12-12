import { expect, test } from 'bun:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { classifyRoute } from '../src/lib/access/scope-policy.ts'
import { serverStartPrefix, launchCommand, ownResponsibilityFor, readOwnResponsibility, wrapForDisclaim, writeOwnResponsibility } from '../src/lib/bot/own-responsibility.ts'
import { runExecDisclaimed, type ExecBackend } from '../src/commands/exec-disclaimed.ts'
import { mkdtemp } from './tmp.ts'
import { keepsEnvironment } from '../src/binary.ts'
import { newSession } from '../src/lib/system/tmux.ts'

const SELF = ['/opt/demo/bun', '/opt/demo/cli.ts']
const wrapped = (cmd: string) => { const d = wrapForDisclaim(cmd, SELF); if (!d.wrap) throw new Error(d.why); return d.cmd }
const PRE = "exec '/opt/demo/bun' '/opt/demo/cli.ts' internal exec-disclaimed"

test('a simple command is wrapped so the disclaim lands on the program, not on sh', () => {
  expect(wrapped('claude --model opus --channels server:mail')).toBe(`${PRE} claude --model opus --channels server:mail`)
  expect(wrapped(`claude --append-system-prompt 'a b' --x "c d"`)).toBe(`${PRE} claude --append-system-prompt 'a b' --x "c d"`)
})

test('leading VAR=value words go through env; the program is still what is disclaimed', () => {
  expect(wrapped('FOO=1 BAR="x y" claude --chrome')).toBe(`${PRE} env FOO=1 BAR="x y" claude --chrome`)
})

test('compound shell, shells and builtins are left as written, with a reason', () => {
  for (const cmd of ['cd /tmp/demo && claude', 'claude | tee log', 'claude; true', 'claude $(pwd)', 'sh -c "claude"', 'FOO=1 bash -lc claude', 'exec claude', "claude 'unbalanced", '  ']) {
    const d = wrapForDisclaim(cmd, SELF)
    expect(d.wrap).toBe(false)
    expect(d.wrap === false && d.why.length > 0).toBe(true)
  }
  expect(wrapped('claude --dir $HOME/demo')).toContain('$HOME/demo')
})

test('the setting: computer-wide, off until turned on, an agent may override, other systems never wrap', async () => {
  const home = await mkdtemp('/tmp/sya-resp-')
  expect(readOwnResponsibility(home)).toBe(false) // no file: off for now (a new install writes true)
  writeOwnResponsibility(home, true)
  expect(readOwnResponsibility(home)).toBe(true)
  await Bun.write(join(home, 'computer-settings.json'), '{"other":1}\n') // file without the key: off
  expect(readOwnResponsibility(home)).toBe(false)
  writeOwnResponsibility(home, true)
  expect(readOwnResponsibility(home)).toBe(true)
  writeOwnResponsibility(home, false)
  expect(readOwnResponsibility(home)).toBe(false)
  writeOwnResponsibility(home, true)
  expect(ownResponsibilityFor({}, true)).toBe(true)
  expect(ownResponsibilityFor({}, false)).toBe(false)
  expect(ownResponsibilityFor({ BOT_OWN_RESPONSIBILITY: 'off' }, true)).toBe(false)
  expect(ownResponsibilityFor({ BOT_OWN_RESPONSIBILITY: 'on' }, false)).toBe(true)
  const o = { raw: {}, computerOn: true, selfRun: SELF, exists: () => true }
  expect(launchCommand('claude', { ...o, platform: 'darwin' }).cmd).toContain('exec-disclaimed')
  expect(launchCommand('claude', { ...o, platform: 'linux' })).toEqual({ cmd: 'claude' })
  expect(launchCommand('claude', { ...o, computerOn: false, platform: 'darwin' })).toEqual({ cmd: 'claude' })
  const gone = launchCommand('claude', { ...o, platform: 'darwin', exists: () => false })
  expect(gone.cmd).toBe('claude')
  expect(gone.note).toContain('does not exist')
  const c = launchCommand('cd x && claude', { ...o, platform: 'darwin' })
  expect(c.cmd).toBe('cd x && claude')
  expect(c.note).toContain('not applied')
})

function backend(over: Partial<ExecBackend> & { calls?: string[] } = {}): ExecBackend & { calls: string[]; lines: string[] } {
  const calls = over.calls ?? []
  const lines: string[] = []
  return {
    platform: 'darwin',
    disclaimExec: argv => { calls.push(`disclaim ${argv.join(' ')}`); return -1 },
    plainExec: argv => { calls.push(`plain ${argv.join(' ')}`); return -1 },
    runChild: async argv => { calls.push(`child ${argv.join(' ')}`); return 7 },
    log: l => lines.push(l),
    ...over, calls, lines,
  }
}

test('exec-disclaimed passes its arguments through untouched and disclaims on macOS', async () => {
  const b = backend()
  await runExecDisclaimed(['claude', '--model', 'opus', '--flag=a b'], b, {})
  expect(b.calls[0]).toBe('disclaim claude --model opus --flag=a b')
})

test('when the system call is missing it falls back to a plain exec, then a child, and keeps the exit code', async () => {
  const b = backend()
  expect(await runExecDisclaimed(['claude'], b, {})).toBe(7)
  expect(b.calls).toEqual(['disclaim claude', 'plain claude', 'child claude'])
  expect(b.lines.join('\n')).toContain('system call is missing')
})

test('on another system it does not try to disclaim', async () => {
  const b = backend({ platform: 'linux' })
  await runExecDisclaimed(['claude', 'x'], b, {})
  expect(b.calls[0]).toBe('plain claude x')
  expect(b.lines[0]).toContain('linux')
})

test('no command is a usage error', async () => {
  const b = backend()
  expect(await runExecDisclaimed([], b, {})).toBe(2)
  expect(b.calls).toEqual([])
})

// The route
const owner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked' } satisfies RouteCtx
async function route(platform: NodeJS.Platform) {
  const seeyouraiHome = join(await mkdtemp('/tmp/sya-resp-'), '.seeyourai')
  const r = webRoute({ seeyouraiHome, port: 45123, hasSession: async () => false,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    botAdmin: { ownResponsibilityPlatform: platform } })
  const call = async (ctx: RouteCtx, body?: object) => {
    const res = await r(new Request('http://demo-host:45123/api/own-responsibility', { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), ctx)
    return { status: res?.status, body: await res?.json() }
  }
  return { call, seeyouraiHome }
}

test('an Owner turns it on and it is saved for the computer', async () => {
  const { call, seeyouraiHome } = await route('darwin')
  expect(await call(owner)).toEqual({ status: 200, body: { enabled: false, supported: true, isOwner: true } })
  expect((await call(owner, { enabled: 'yes' })).status).toBe(400)
  expect(await call(owner, { enabled: true })).toEqual({ status: 200, body: { enabled: true, supported: true, isOwner: true } })
  expect(readOwnResponsibility(seeyouraiHome)).toBe(true)
  })

test('elsewhere than macOS it reports unsupported and refuses a change', async () => {
  const { call, seeyouraiHome } = await route('linux')
  expect((await call(owner)).body).toMatchObject({ supported: false })
  expect((await call(owner, { enabled: true })).status).toBe(409)
  expect(readOwnResponsibility(seeyouraiHome)).toBe(false)
})

test('changing it is Owner-only: full, chat, loopback and host are refused', async () => {
  expect(classifyRoute('POST', '/api/own-responsibility')).toBe('owner')
  const { call, seeyouraiHome } = await route('darwin')
  for (const ctx of [{ ...owner, scope: 'full' }, { ...owner, scope: 'chat' }, { access: 'full', via: 'loopback' }, { access: 'full', via: 'host' }] satisfies RouteCtx[]) {
    expect((await call(ctx, { enabled: true })).status).toBe(403)
  }
  expect(readOwnResponsibility(seeyouraiHome)).toBe(false)
})

test('the agent-level setting cannot be changed through the config route by a non-owner full session', async () => {
  const dir = await mkdtemp('/tmp/sya-resp-')
  const seeyouraiHome = join(dir, '.seeyourai')
  await mkdir(join(seeyouraiHome, 'bots'), { recursive: true })
  await Bun.write(join(seeyouraiHome, 'bots', 'helperbot.env'), `BOT_DIR=${join(dir, 'helperbot')}\nBOT_CMD=true\n`)
  const r = webRoute({ seeyouraiHome, port: 45123, hasSession: async () => false,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) } })
  const post = async (ctx: RouteCtx) => (await r(new Request('http://demo-host:45123/api/bot/helperbot/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'BOT_OWN_RESPONSIBILITY', value: 'on' }) }), ctx))?.status
  for (const ctx of [{ ...owner, scope: 'full' }, { access: 'full', via: 'loopback' }, { access: 'full', via: 'host' }] satisfies RouteCtx[]) expect(await post(ctx)).toBe(403)
  expect(await post({ ...owner, signIn: true })).toBe(200)
})

test('the tmux server starts through exec-disclaimed on macOS when on, plainly when off, elsewhere or without the program', () => {
  const o = { computerOn: true, selfRun: SELF, exists: () => true }
  expect(serverStartPrefix({ ...o, platform: 'darwin' })).toEqual([...SELF, 'internal', 'exec-disclaimed'])
  expect(serverStartPrefix({ ...o, platform: 'linux' })).toEqual([])
  expect(serverStartPrefix({ ...o, computerOn: false, platform: 'darwin' })).toEqual([])
  expect(serverStartPrefix({ ...o, exists: () => false, platform: 'darwin' })).toEqual([])
})

test('newSession puts the prefix in front of tmux and nothing when there is none (own socket, never the live server)', async () => {
  const tmp = await mkdtemp('/tmp/sya-resp-')
  const saved = { TMUX: process.env.TMUX, TMUX_PANE: process.env.TMUX_PANE, TMUX_TMPDIR: process.env.TMUX_TMPDIR }
  delete process.env.TMUX
  delete process.env.TMUX_PANE
  process.env.TMUX_TMPDIR = tmp
  const seen: string[][] = []
  const spawn = Bun.spawn
  // @ts-expect-error record the argv instead of running it: nothing is started or killed
  Bun.spawn = (argv: string[]) => { seen.push(argv); return spawn(['true']) }
  try {
    await newSession('demo', { cwd: tmp, command: ['sleep', '1'], prefix: [...SELF, 'internal', 'exec-disclaimed'] })
    await newSession('demo', { cwd: tmp, command: ['sleep', '1'], prefix: [] })
  } finally {
    Bun.spawn = spawn
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
  expect(seen.map(a => a.slice(0, 6)).filter(a => a.includes('new-session'))).toEqual([[...SELF, 'internal', 'exec-disclaimed', 'tmux', 'new-session'], ['tmux', 'new-session', '-d', '-s', 'demo', '-c']])
})

test('newSession retries without the prefix when the prefixed start fails, and skips it when a server is running', async () => {
  const tmp = await mkdtemp('/tmp/sya-resp-')
  const saved = { TMUX: process.env.TMUX, TMUX_PANE: process.env.TMUX_PANE, TMUX_TMPDIR: process.env.TMUX_TMPDIR }
  delete process.env.TMUX
  delete process.env.TMUX_PANE
  process.env.TMUX_TMPDIR = tmp
  const seen: string[][] = []
  let serverRuns = false
  const spawn = Bun.spawn
  // @ts-expect-error record the argv instead of running it: nothing is started or killed
  Bun.spawn = (argv: string[]) => {
    seen.push(argv)
    if (argv[1] === 'show-environment') return spawn(serverRuns ? ['echo', 'PATH=/usr/bin'] : ['false'])
    if (argv[0] !== 'tmux' && argv.includes('new-session')) return spawn(['false']) // the prefixed start fails
    return spawn(['true'])
  }
  try {
    const prefix = [...SELF, 'internal', 'exec-disclaimed']
    expect(await newSession('demo', { cwd: tmp, command: ['sleep', '1'], prefix })).toBe(true)
    serverRuns = true
    seen.length = 0
    expect(await newSession('demo', { cwd: tmp, command: ['sleep', '1'], prefix })).toBe(true)
  } finally {
    Bun.spawn = spawn
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
  expect(seen.filter(a => a.includes('new-session')).every(a => a[0] === 'tmux')).toBe(true)
})

test('a failing probe leaves the launch and the tmux server plain', () => {
  const o = { computerOn: true, selfRun: SELF, exists: () => true, platform: 'darwin' as const, probe: () => false }
  expect(serverStartPrefix(o)).toEqual([])
  expect(launchCommand('claude', { raw: {}, ...o })).toEqual({ cmd: 'claude', note: expect.stringContaining('does not run here') })
})

test('exec-disclaimed keeps the environment it is given: the compiled entry skips the tool path for that verb only', async () => {
  expect(keepsEnvironment(['internal', 'exec-disclaimed', 'claude'])).toBe(true)
  expect(keepsEnvironment(['internal', 'watchdog'])).toBe(false)
  expect(keepsEnvironment(['agent', 'list'])).toBe(false)
  const env = { PATH: '/pin:/usr/bin:/bin', SEEYOURAI_SHELL_PATH: '/pin:/usr/bin:/bin' }
  const seen: Array<Record<string, string | undefined>> = []
  const b = { ...backend(), disclaimExec: (_a: string[], e: Record<string, string | undefined>) => { seen.push({ ...e }); return -1 } }
  await runExecDisclaimed(['claude'], b, env)
  expect(seen[0]!.PATH).toBe('/pin:/usr/bin:/bin')
  expect(seen[0]!.SEEYOURAI_SHELL_PATH).toBe('/pin:/usr/bin:/bin')
})
