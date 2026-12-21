// The sandbox of the inject tests (inject*.test.ts): a private tmux server, a temp
// SEEYOURAI_HOME per test, a stand-in for Claude Code (fixtures/fake-claude.ts), and the
// harness launching a provider bot in it. One file each, so they run side by side.
import { afterAll, afterEach, beforeAll, beforeEach } from 'bun:test'
import { missing } from './helpers/capabilities.ts'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { channelEnvelope } from '../channels/web/inject.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { capturePane, newSession } from '../src/lib/system/tmux.ts'
import { turnSeemsOver, type OpenTurn } from '../src/lib/claude/turn.ts'
import { killTestServer, stopServers } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'

export const ROOT = join(import.meta.dir, '..')
export const CLI = join(ROOT, 'src', 'cli.ts')
export let sock: string
export let healthz: ReturnType<typeof Bun.serve>
export let home: string
export let fake: string
export let launch: ReturnType<typeof Bun.spawn> | undefined

// A stand-in session redraws within 30ms: half the real look interval is plenty, and every
// wait that has to run out (an Enter that did not submit) takes half as long.
const LOOK_MS = '50'

/** Call once at the top of a test file. */
export function useInjectSandbox(): void {
  // Where these cannot run (a job's sandbox), the files' tests are skipped (needs) and nothing here starts.
  if (missing('listen', 'tmux')) return
  const savedTmux = process.env.TMUX_TMPDIR
  beforeAll(() => {
    sock = mkdtempSync('/tmp/bhi-')
    process.env.TMUX_TMPDIR = sock
    process.env.BOT_INJECT_LOOK_MS = LOOK_MS
    // The CLI starts the machine's daemon when none answers; be the one that does.
    healthz = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ service: 'seeyourai' }) })
  })
  afterAll(async () => {
    healthz.stop(true)
    delete process.env.BOT_INJECT_LOOK_MS
    await killTestServer(sock)
    if (savedTmux === undefined) delete process.env.TMUX_TMPDIR
    else process.env.TMUX_TMPDIR = savedTmux
    rmSync(sock, { recursive: true, force: true })
  })
  beforeEach(() => {
    home = mkdtempSync('/tmp/bhi-home-')
    fake = join(home, 'fake')
    for (const d of ['bots', 'fake', 'user', 'bot/schedules', 'channels/pip/web/threads']) mkdirSync(join(home, d), { recursive: true })
  })
  afterEach(async () => {
    await killTestServer(sock)
    launch?.kill()
    await launch?.exited
    launch = undefined
    await stopServers(f('mcp.pids'))
    rmSync(home, { recursive: true, force: true })
  })
}

export const f = (n: string) => join(fake, n)
export const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
// Only whole lines: the fake is mid-append while a long prompt is being written.
export const submitted = () => read(f('submitted.jsonl')).split('\n').slice(0, -1).filter(Boolean).map(l => JSON.parse(l) as string)
export const thread = (t = 'main') => join(home, 'channels', 'pip', 'web', 'threads', `${t}.jsonl`)
/** Per thread, how many whole lines the server has read: its byte cursor turned into a line count (an old line-count state as is). */
export const processed = (): Record<string, number> => {
  const st = JSON.parse(read(join(home, 'channels', 'pip', 'web', '.server-state.json')) || '{}') as { processed?: Record<string, number>; cursors?: Record<string, { off: number }> }
  const out: Record<string, number> = { ...(st.processed ?? {}) }
  for (const [t, c] of Object.entries(st.cursors ?? {})) out[t] = existsSync(thread(t)) ? readFileSync(thread(t)).subarray(0, c.off).filter(b => b === 10).length : 0
  return out
}
export const say = (text: string, id: string, t = 'main') =>
  appendFileSync(thread(t), JSON.stringify({ direction: 'in', text, ts: '2030-01-01T00:00:00Z', id }) + '\n')
export async function until(pred: () => boolean | Promise<boolean>, what: string, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await pred()) return
    await Bun.sleep(50)
  }
  const pane = await capturePane('pip').catch(() => null)
  throw new Error(`timed out: ${what}\nlog: ${read(join(home, 'bot/.watchdog/harness.log'))}\nmcp: ${read(f('mcp.err'))}\npane: ${pane}`)
}
export const cliEnv = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH!, HOME: join(home, 'user'), TMUX_TMPDIR: sock, SEEYOURAI_HOME: home, SEEYOURAI_PORT: String(healthz.port),
  SEEYOURAI_APP_PORT: 'off', SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: home, FAKE_DIR: fake, TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
  // Git stays in the test's own folders when the temp folder sits inside a checkout (tests/preload.ts sets it).
  ...(process.env.GIT_CEILING_DIRECTORIES ? { GIT_CEILING_DIRECTORIES: process.env.GIT_CEILING_DIRECTORIES } : {}),
  ANTHROPIC_API_KEY: 'sk-operator', CLAUDE_CODE_OAUTH_TOKEN: 'operator-oauth',
  // A retry of the web channel need not wait 2s here.
  BOT_INJECT_RETRY_MS: '200', BOT_INJECT_LOOK_MS: LOOK_MS, ...extra,
})
export const OLLAMA = () => ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny', `BOT_PROVIDER_URL=http://127.0.0.1:${healthz.port}`]
/** A bot with its reply tool alone: said out loud, since without the line it gets the fallback. */
export const TOOL = () => [...OLLAMA(), 'BOT_PROVIDER_REPLY_FALLBACK=0']
export function declare(lines: string[] = TOOL()) {
  writeFileSync(join(home, 'claude'), `#!/bin/sh\nexec bun ${ROOT}/tests/fixtures/fake-claude.ts "$@"\n`, { mode: 0o755 })
  writeFileSync(join(home, 'bots', 'pip.env'), [`BOT_DIR=${home}/bot`, 'GIT_SYNC=off', 'HEARTBEAT=off', ...(lines.some(l => l.startsWith('BOT_CMD=')) ? [] : [`BOT_CMD='${home}/claude'`]), ...lines, ''].join('\n'))
}
/** `seeyourai launch pip`, ended after the test. */
export function launchPip(env: Record<string, string>): void {
  launch = Bun.spawn(['bun', CLI, 'launch', 'pip'], { env, stdout: 'ignore', stderr: 'ignore' })
}
export async function up(extra: Record<string, string> = {}, lines?: string[]) {
  declare(lines)
  launchPip(cliEnv(extra))
  await until(() => read(f('mcp.err')).includes('up as "pip"'), 'the bot and its web server to start', 25000)
}

// --- a bot that answers by its final text ---------------------------------------------

export const TEXT = () => [...OLLAMA(), 'BOT_PROVIDER_REPLY_FALLBACK=1']
export const turns = () => read(f('turns.jsonl')).split('\n').filter(Boolean).map(l => (JSON.parse(l) as string[]).map(p => / id="([^"]*)"/.exec(p)?.[1] ?? p.split('\n')[0]!.slice(0, 15)))
export const outs = (t = 'main') => read(thread(t)).split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.direction === 'out')
export const answers = (t = 'main') => outs(t).filter(r => !r.undelivered).map(r => r.unmatched ? `told ${r.unmatched}` : r.text)
export const at = (text: string, id: string, sec: number, t = 'main') =>
  appendFileSync(thread(t), JSON.stringify({ direction: 'in', text, ts: `2030-01-01T00:00:0${sec}Z`, id }) + '\n')
export const context = () => resolveBotContext({ selfHarnessDir: ROOT, botEnvPath: join(home, 'bots/pip.env'), botNameOverride: 'pip', env: cliEnv() })
export const upText = (extra: Record<string, string> = {}, cmd = `${home}/claude`) => up(extra, [`BOT_CMD='${cmd}'`, ...TEXT()])
/** By the wall clock alone: a turn noted without the monotonic clock, as before it had one. */
export const seems = (dir: string, t: OpenTurn, pane: string, now: number) => turnSeemsOver(dir, { ...t, mono: undefined }, pane, { wall: now, mono: now })

// --- typing into a session ------------------------------------------------------------

export const dir = () => join(home, 'providers', 'pip')
export const MSG = channelEnvelope('one\ntwo', { id: 'm1', thread: 'main' })
export const screen = async () => (await capturePane('pip')) ?? ''
export const start = async () => {
  await newSession('pip', { cwd: '/tmp', command: ['bun', join(ROOT, 'tests/fixtures/fake-claude.ts')], env: cliEnv({ BOT_NAME: 'pip', CLAUDE_CONFIG_DIR: join(dir(), 'claude') }) })
  await until(async () => (await screen()).includes('for shortcuts'), 'the box')
}
export const SHORT = channelEnvelope('one', { id: 'm1', thread: 'main' }) // shown as it is, not as a marker
export const unseen = { ok: false, reason: 'an earlier message was pasted and has not shown up in the input box yet' } as const
const lines = () => read(thread()).split('\n').filter(Boolean).map(l => JSON.parse(l))
export const toldOf = () => lines().flatMap(l => l.unmatched ?? [])
export const unsureOf = () => lines().flatMap(l => l.unsure ?? [])
