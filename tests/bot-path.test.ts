// `seeyourai update` typed by a bot must find the command, whatever the shell profiles say: on
// Linux a tmux server started by a service or cron has a PATH without the install folder, and
// a bot's shell is not a login shell, so nothing else puts it there.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { botPath, resolveBotContext } from '../src/lib/bot/config.ts'
import { withToolPath } from '../src/binary.ts'
import { selfBinDirs } from '../src/lib/system/tool-dirs.ts'
import { newSession } from '../src/lib/system/tmux.ts'
import { killTestServer, paneSignal } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'

const service = '/usr/bin:/bin'

test('the folders of the command: the home bin, and where the running binary is', () => {
  expect(selfBinDirs('/h/.seeyourai', '/usr/bin/bun')).toEqual(['/h/.seeyourai/bin'])
  expect(selfBinDirs('/h/.seeyourai', '/opt/tools/seeyourai')).toEqual(['/h/.seeyourai/bin', '/opt/tools'])
  expect(selfBinDirs('/h/.seeyourai', '/h/.seeyourai/bin/seeyourai')).toEqual(['/h/.seeyourai/bin'])
})

test('a bot PATH has the command folder before the tools and the inherited PATH, once', () => {
  const own = selfBinDirs('/h/.seeyourai', '/opt/tools/seeyourai')
  const once = botPath(service, undefined, own)
  const dirs = once.split(':')
  expect(dirs.slice(0, 2)).toEqual(['/h/.seeyourai/bin', '/opt/tools'])
  expect(dirs.indexOf('/h/.seeyourai/bin')).toBeLessThan(dirs.indexOf('/usr/bin'))
  expect(botPath(once, undefined, own)).toBe(once)
  expect(botPath('/h/.seeyourai/bin:/usr/bin', undefined, own).split(':').filter(d => d === '/h/.seeyourai/bin')).toHaveLength(1)
})

test("a bot's launch environment carries the command folder, from a PATH that lacks it", async () => {
  const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: '/nonexistent/none.env', botNameOverride: 'pathbot', env: { PATH: service, SEEYOURAI_HOME: process.env.SEEYOURAI_HOME } })
  expect(ctx.childEnv.PATH!.split(':')).toContain(join(ctx.seeyouraiHome, 'bin'))
  expect(ctx.childEnv.PATH!.split(':')).toContain('/usr/bin')
})

// tmux gives a new pane the PATH of the client that asked for it (spawn.c), NOT the server's
// and not `-e PATH=` (measured on tmux 3.x: the -e value is ignored). So the PATH of the process
// that starts a bot's session is what its first pane has: withToolPath makes that one right.
const hasTmux = Bun.which('tmux') !== null
const sockDir = mkdtempSync('/tmp/bht-p-')
const before = { tmpdir: process.env.TMUX_TMPDIR, path: process.env.PATH }
beforeAll(() => {
  if (process.env.TMUX) throw new Error('not isolated from the live tmux server')
  process.env.TMUX_TMPDIR = sockDir
})
afterAll(async () => {
  await killTestServer(sockDir)
  rmSync(sockDir, { recursive: true, force: true })
  process.env.PATH = before.path
  if (before.tmpdir === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = before.tmpdir
})

needs('tmux').test.if(hasTmux)('a session started by a process with the command folder on its PATH has it, on a server without', async () => {
  const tmuxDir = join(Bun.which('tmux')!, '..')
  process.env.PATH = `${tmuxDir}:${service}` // the server starts with this one
  expect(await newSession('first', { cwd: '/', command: ['cat'] })).toBe(true)
  const env: Record<string, string | undefined> = { PATH: service, SEEYOURAI_HOME: '/example/home' }
  withToolPath(env)
  process.env.PATH = env.PATH // the client that starts the bot's session
  const out = join(sockDir, 'path.txt')
  expect(await newSession('bot', { cwd: '/', command: ['sh', '-c', `printf %s "$PATH" > ${out}; tmux wait-for -S pathseen; cat`] })).toBe(true)
  await paneSignal('pathseen')
  expect(readFileSync(out, 'utf8').split(':')).toContain('/example/home/bin')
})
