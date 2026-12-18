// The app guard when the disk does not answer: it decides within its own time limit, never allows a path
// it needed but could not resolve, and a lookup stuck in the kernel does not keep the hook process alive.
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AFTER_MS, decideToolCall, decideToolCallTimed, defaultGuardDeps, runAppGuard, RESOLVE_BUDGET_MS, Unresolved, type GuardDeps, type GuardEnv } from '../src/lib/bot/app-guard.ts'
import { noticeGuardBlock, noticeSlowDisk } from '../src/lib/bot/app-guard-notice.ts'
import { APP_GUARD_HOOK_TIMEOUT_S, provisionHooks } from '../src/commands/bot-folder.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let slow: string
let A: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-guard-slow-')))
  home = join(root, 'home')
  slow = join(root, 'Volumes', 'demo-drive')
  A = join(root, 'Applications')
  mkdirSync(join(A, 'Foo.app', 'Contents'), { recursive: true })
  mkdirSync(join(home, 'work'), { recursive: true })
  mkdirSync(join(home, 'Library', 'Containers', 'com.example.app'), { recursive: true })
  mkdirSync(slow, { recursive: true })
})

const BUDGET = 150
const never = new Promise<string>(() => {})
/** Real lookups, except under `stuck` (a drive that never answers). Counts every lookup asked for. */
const deps = (stuck: (p: string) => boolean = p => p === slow || p.startsWith(slow + '/'), asked: string[] = []): GuardDeps => ({
  home, roots: [A, join(home, 'Applications')], budgetMs: BUDGET,
  resolve: async p => { asked.push(p); if (stuck(p)) return never; return realpathSync(p) },
})
const call = (command: string, cwd = join(home, 'work')) => ({ tool_name: 'Bash', tool_input: { command }, cwd })
const timed = async (input: unknown, d: GuardDeps) => {
  const t0 = performance.now()
  const r = await decideToolCallTimed(input, d)
  return { ...r, ms: performance.now() - t0 }
}

describe('a drive that never answers', () => {
  test('a command naming it is refused with one clear sentence, within the budget', async () => {
    const r = await timed(call(`ls -d ${slow}/projects ${home}/work`), deps())
    expect(r.result.block).toBe(true)
    expect(r.result.unchecked).toBe(`${slow}/projects`)
    expect(r.result.reason).toBe(`Blocked by seeyourai: could not check ${slow}/projects: the disk did not answer; try again, or tell the owner macOS may be showing a permission question.`)
    expect(r.ms).toBeGreaterThanOrEqual(BUDGET - 5)
    expect(r.ms).toBeLessThan(BUDGET + 500)
  })
  test('commands that do not name it are answered at once, from real lookups', async () => {
    for (const c of ['ls -la', 'git status', `cat ${home}/work/notes.md`, 'rg foo src']) {
      const r = await timed(call(c), deps())
      expect(r.result.block, c).toBe(false)
      expect(r.unresolved, c).toEqual([])
      expect(r.ms, c).toBeLessThan(BUDGET)
    }
  })
  test('a block that needs no lookup keeps its own reason', async () => {
    const all = deps(() => true)
    const app = await timed(call(`ls ${slow}/x; rm -rf ${A}/Foo.app`), all)
    expect(app.result.block).toBe(true)
    expect(app.result.reason).toContain('would change an application')
    const box = await timed(call('cat ~/Library/Containers/com.example.app/x'), all)
    expect(box.result.reason).toContain("another app's container")
    const walk = await timed(call('du -sh ~'), all)
    expect(walk.result.reason).toContain('walk over the home folder')
  })
  test('a symlink into an app on the stalled drive is refused, not allowed', async () => {
    symlinkSync(join(A, 'Foo.app', 'Contents'), join(slow, 'link'))
    const r = await timed(call(`rm -rf ${slow}/link/MacOS`), deps())
    expect(r.result.block).toBe(true)
    expect(r.result.reason).toContain('could not check')
    // The same command when the drive answers: caught as an app write.
    const ok = await timed(call(`rm -rf ${slow}/link/MacOS`), deps(() => false))
    expect(ok.result.reason).toContain('would change an application')
  })
  test('Write, Read, Glob and Grep on the stalled drive are refused too', async () => {
    for (const [tool_name, tool_input] of [['Write', { file_path: `${slow}/a.txt` }], ['Read', { file_path: `${slow}/a.txt` }], ['Glob', { pattern: '*.ts', path: slow }], ['Grep', { pattern: 'x', path: `${slow}/src` }]] as const) {
      const r = await timed({ tool_name, tool_input, cwd: join(home, 'work') }, deps())
      expect(r.result.block, tool_name).toBe(true)
      expect(r.result.reason, tool_name).toContain('could not check')
    }
  })
  test('when the current folder is on it, even a plain word is refused (the shell could not start there either)', async () => {
    const r = await timed(call('echo hi', slow), deps())
    expect(r.result.block).toBe(true)
    expect(r.result.reason).toContain(`could not check ${slow}`)
  })
  test('each distinct path is looked up once; the home once; names no disk accepts never', async () => {
    const asked: string[] = []
    const long = 'x'.repeat(300)
    const r = await timed(call(`ls src src ./src ${long} && cat ${long}/a src/b; ls ~ ~`), deps(() => false, asked))
    expect(r.result.block).toBe(false)
    expect(new Set(asked).size).toBe(asked.length)
    expect(asked.filter(p => p === home).length).toBe(1)
    expect(asked.some(p => p.includes(long))).toBe(false)
  })
  test('a resolver that throws or rejects is "not there", as before; never a crash', async () => {
    const d: GuardDeps = { ...deps(), resolve: p => { if (p.endsWith('boom')) throw new Error('EIO'); return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })) } }
    const r = await timed(call('cat boom other'), d)
    expect(r.result.block).toBe(false)
    expect(r.ms).toBeLessThan(BUDGET)
  })
  test('the default budget is a few seconds', () => {
    expect(defaultGuardDeps().budgetMs).toBe(RESOLVE_BUDGET_MS)
    expect(RESOLVE_BUDGET_MS).toBeLessThanOrEqual(3000)
  })
})

describe('the synchronous decision never reads "did not answer" as allowed', () => {
  const env = (stuck: string): GuardEnv => ({ home, roots: [A], realpath: p => { if (p.startsWith(stuck)) throw new Unresolved(p); return realpathSync(p) } })
  test('a stuck path blocks; a stuck home blocks unless the written form already decides', () => {
    expect(decideToolCall(call(`cat ${slow}/a`), env(slow)).reason).toContain(`could not check ${slow}/a`)
    expect(decideToolCall(call('cat notes.md'), env(slow)).block).toBe(false)
    expect(decideToolCall(call('cat notes.md'), env(home)).reason).toContain('could not check')
    expect(decideToolCall(call(`rm -rf ${A}/Foo.app`), env(root)).reason).toContain('would change an application')
  })
})

describe('the hook', () => {
  test('logs one line, tells the agent through onSlowDisk, refuses with exit 2', async () => {
    const lines: string[] = []
    const slowSeen: string[][] = []
    const reads: string[] = []
    const r = await runAppGuard(JSON.stringify(call(`ls -d ${slow}/projects`)), async m => { lines.push(m) }, deps(), 'helperbot', async t => { reads.push(t) }, async (p, t) => { slowSeen.push([p, t]) })
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('could not check')
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain('app-guard: the disk did not answer within 0.1 s for')
    expect(lines[0]).toContain('agent helperbot was refused on Bash')
    expect(slowSeen).toEqual([[`${slow}/projects`, `ls -d ${slow}/projects`]])
    expect(reads).toEqual([])
  })
  test('a notice or log that hangs does not hold the answer back', async () => {
    const t0 = performance.now()
    const r = await runAppGuard(JSON.stringify(call(`ls ${slow}/x`)), () => never.then(() => {}), deps(), 'helperbot', undefined, () => never.then(() => {}))
    expect(r.code).toBe(2)
    expect(performance.now() - t0).toBeLessThan(BUDGET + AFTER_MS + 500)
  }, 10_000)
  test('the process exits with its answer while a lookup is stuck in the kernel', async () => {
    // A FIFO with no writer: opening it blocks in the kernel, on another thread, like a drive that never answers.
    const fifo = join(root, 'fifo')
    expect(Bun.spawnSync(['mkfifo', fifo]).exitCode).toBe(0)
    const script = join(root, 'hook.ts')
    writeFileSync(script, `
      import { open } from 'node:fs/promises'
      import { runAppGuard } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'lib', 'bot', 'app-guard.ts'))}
      const deps = { home: ${JSON.stringify(home)}, roots: [${JSON.stringify(A)}], budgetMs: 300,
        resolve: async (p) => { if (p.startsWith(${JSON.stringify(slow)})) { await open(${JSON.stringify(fifo)}, 'r'); } return p } }
      const r = await runAppGuard(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls ${slow}/x' }, cwd: ${JSON.stringify(home)} }), async () => {}, deps)
      process.stderr.write(r.stderr)
      process.exit(r.code)
    `)
    const t0 = performance.now()
    const p = Bun.spawn([process.execPath, script], { stdout: 'pipe', stderr: 'pipe' })
    const killer = setTimeout(() => p.kill(9), 8000)
    const code = await p.exited
    clearTimeout(killer)
    expect(code).toBe(2)
    expect(await new Response(p.stderr).text()).toContain('could not check')
    expect(performance.now() - t0).toBeLessThan(5000)
  }, 15_000)
})

describe('settings and notices', () => {
  test('the hook gets its own limit, above the guard\'s budget plus its after-work', async () => {
    const botDir = join(root, 'bot')
    mkdirSync(join(botDir, '.claude'), { recursive: true })
    await provisionHooks(makeTestCtx('helperbot', { botDir, harnessDir: botDir }))
    const s = JSON.parse(readFileSync(join(botDir, '.claude', 'settings.local.json'), 'utf8'))
    const hook = s.hooks.PreToolUse.flatMap((b: any) => b.hooks).find((h: any) => h.command.includes('internal app-guard'))
    expect(hook.timeout).toBe(APP_GUARD_HOOK_TIMEOUT_S)
    expect(APP_GUARD_HOOK_TIMEOUT_S * 1000).toBeGreaterThan(RESOLVE_BUDGET_MS + AFTER_MS + 2000)
    expect(APP_GUARD_HOOK_TIMEOUT_S).toBeLessThan(60)
  })
  test('the slow-disk notice is once a day per agent, on its own stamp', async () => {
    let t = 1_000_000
    const sent: string[] = []
    const d = { stateDir: join(root, 'state'), now: () => t, sendAgent: async (m: string) => { sent.push(m); return true } }
    expect(await noticeSlowDisk('helperbot', `/Volumes/demo-drive/x`, `ls /Volumes/demo-drive/x`, d)).toBe(true)
    expect(sent[0]).toContain(`could not look up /Volumes/demo-drive/x`)
    expect(sent[0]).toContain('Tell the owner in chat')
    expect(await noticeSlowDisk('helperbot', `/Volumes/demo-drive/x`, `ls /Volumes/demo-drive/x`, d)).toBe(false)
    // The read-guard notice has its own stamp, so one does not silence the other.
    expect(await noticeGuardBlock('helperbot', 'du -sh ~', d)).toBe(true)
    t += 24 * 3600_000
    expect(await noticeSlowDisk('helperbot', `/Volumes/demo-drive/x`, `ls /Volumes/demo-drive/x`, d)).toBe(true)
  })
})
