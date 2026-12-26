// Jobs and clones on one of a computer's Claude accounts (ai-setup/claude-accounts.ts): which one they get, that a job on the
// second reads nothing of the first one's folder and its sandbox closes both sign-ins, that a running one stays put, what
// its record says, and the owner's switch of a worker. Stand-in programs, invented names, temp homes.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { localWorkQueue } from '../src/commands/web-routes.ts'
import { normalizeUsage } from '../src/plan/limits.ts'
import { claudeAccountUsers } from '../src/workers/claude-account-users.ts'
import type { ClaudeAccountChange } from '../src/ai-setup/view.ts'
import { addClaudeAccount, applyAccountChange, claudeAccounts, removeClaudeAccount } from '../src/ai-setup/claude-accounts.ts'
import { accountForClone, prepareCloneFolder } from '../src/instances/clone-account.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { claim as claimJob, finish, newJob } from '../src/workers/job-store.ts'
import { harnessBillingLabel } from '../src/workers/run-record.ts'
import { commandProof, createWorkerCommandService, describeCommand, parseCommandSpec, parseWorkerInfo, type WorkerCommandClaim, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { runManagementCommand } from '../src/workers/worker-manage.ts'
import { loadPrimary, primaryPath } from '../src/workers/worker-primary.ts'
import { runJob, sweepLeftovers } from '../src/workers/worker-run-job.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'

const primaryAccount = (home: string) => claudeAccounts(home).find(a => a.primary)!
const setPrimaryAccount = (home: string, id: string) => applyAccountChange(home, { do: 'use', id })

const homes: string[] = []
afterAll(() => { for (const d of homes) rmSync(d, { recursive: true, force: true }) })

/** A user's home with their own Claude sign-in, a seeyourai home in it, and a second account. */
function computer() {
  const user = realpathSync(mkdtempSync('claude-work-'))
  homes.push(user)
  const home = join(user, '.seeyourai')
  mkdirSync(join(user, '.claude'), { recursive: true })
  mkdirSync(home, { recursive: true })
  writeFileSync(join(user, '.claude', '.credentials.json'), '{"fake":"first-secret"}')
  writeFileSync(join(user, '.claude.json'), '{"fake":"first-state"}')
  const second = addClaudeAccount(home, 'second')
  writeFileSync(join(second.dir!, '.credentials.json'), '{"fake":"second-secret"}')
  return { user, home, second }
}
type Computer = ReturnType<typeof computer>

interface Settings { permissions: { allow: string[]; deny: string[] }; sandbox: { filesystem: { denyRead: string[]; allowRead?: string[] } } }

/** Runs a job with a `claude` that notes its environment and settings; `during` runs while it does. */
async function run(c: Computer, job: Partial<WorkerJobPayload> = {}, o: { env?: Record<string, string>; during?: () => void } = {}) {
  const seen = join(c.user, 'seen')
  const go = join(c.user, 'go')
  for (const f of [seen, go]) rmSync(f, { force: true })
  const bin = join(c.user, 'claude')
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs')
const a = process.argv
const settings = a[a.indexOf('--settings') + 1]
fs.writeFileSync(${JSON.stringify(seen + '.tmp')}, JSON.stringify({ env: process.env, argv: a, settings: JSON.parse(fs.readFileSync(settings, 'utf8')), cwd: process.cwd() }))
fs.renameSync(${JSON.stringify(seen + '.tmp')}, ${JSON.stringify(seen)})
while (!fs.existsSync(${JSON.stringify(go)})) await Bun.sleep(20)
console.log(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [], plugins: [], tools: ['Bash'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.340' }))
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' }))
process.exit(0)
`, { mode: 0o755 })
  const ended: Parameters<JobLink['finish']>[0][] = []
  const steps: string[] = []
  const link: JobLink = { report: async b => { for (const e of b.events) if (e.type === 'progress') steps.push(e.text); return { cancel: false } }, finish: async b => { ended.push(b) } }
  const deps: RunDeps = { home: c.home, userHome: c.user, env: { PATH: '/usr/bin:/bin', HOME: c.user, USER: 'demo', ...o.env }, botDirs: [], bins: { claude: bin }, tailnet: {} as never, toolServer: null, setupBeat: () => () => {}, jobSandbox: async () => ({ ok: true }), authKind: async () => 'plan' }
  const done = runJob({ id: `j-acct${homes.length}${steps.length}001`, prompt: 'x', timeoutSec: 30, jobKey: 'fake', ...job }, link, deps, () => {})
  for (let n = 0; n < 500 && !existsSync(seen) && !ended.length; n++) await Bun.sleep(20)
  o.during?.()
  writeFileSync(go, '')
  await done
  return { ended, steps, seen: existsSync(seen) ? JSON.parse(readFileSync(seen, 'utf8')) as { env: Record<string, string>; settings: Settings; cwd: string } : null }
}

const closes = (s: Settings, path: string): boolean => {
  const under = (p: string) => path === p || path.startsWith(`${p.replace(/\/+$/, '')}/`)
  return s.sandbox.filesystem.denyRead.some(under) && !(s.sandbox.filesystem.allowRead ?? []).some(under)
}
const opens = (s: Settings, path: string): boolean => [...(s.sandbox.filesystem.allowRead ?? []), ...s.permissions.allow.flatMap(r => /^\w+\(\/(\/[^*)]*)/.exec(r)?.[1] ?? [])].some(p => p !== '/' && (path.startsWith(p.replace(/\/+$/, '') + '/') || path === p))

describe('a job on this computer', () => {
  test('after a crash the sessions of its jobs go, on every account, and nobody else\'s', async () => {
    const c = computer()
    const jobs = join(c.home, 'worker', 'jobs')
    mkdirSync(jobs, { recursive: true })
    const projects = [join(c.user, '.claude', 'projects'), join(c.second.dir!, 'projects')]
    for (const p of projects) for (const of of [join(jobs, 'j-crashed01'), join(c.user, 'notes')]) mkdirSync(join(p, escapeCwd(of)), { recursive: true })
    await sweepLeftovers({ home: c.home, userHome: c.user, jobsRoot: jobs, botDirs: [], env: { HOME: c.user } } as unknown as RunDeps, () => {})
    for (const p of projects) expect(readdirSync(p)).toEqual([escapeCwd(join(c.user, 'notes'))])
  })
  test('on the second account: its own folder, nothing of the first one, both sign-ins closed to its commands', async () => {
    const c = computer()
    setPrimaryAccount(c.home, c.second.id)
    const r = await run(c, {}, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-first-token' } })
    expect(r.ended[0]).toMatchObject({ status: 'done', claudeAccount: 'second' })
    expect(r.steps).toContain('Claude account: second')
    const { env, settings } = r.seen!
    expect(env.CLAUDE_CONFIG_DIR).toBe(c.second.dir!)
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    // Not one variable leads to the first account.
    for (const [k, v] of Object.entries(env)) expect([k, v.includes(join(c.user, '.claude')) || v.includes('first')]).toEqual([k, false])
    for (const p of [join(c.user, '.claude', '.credentials.json'), join(c.user, '.claude.json'), join(c.second.dir!, '.credentials.json'), join(c.second.dir!, '.claude.json'), join(c.home, 'claude-accounts.json')]) {
      expect([p, closes(settings, p), opens(settings, p)]).toEqual([p, true, false])
    }
    // The one place in there it gets back: the folder of its own session.
    expect((settings.sandbox.filesystem.allowRead ?? []).filter(p => p.includes('claude-accounts'))).toEqual([join(c.second.dir!, 'projects', r.seen!.cwd.replace(/[^a-zA-Z0-9]/g, '-'))])
  })

  test('on the first account: as before there were accounts, and the second one\'s sign-in is closed too', async () => {
    const c = computer()
    const r = await run(c, {}, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-first-token' } })
    expect(r.ended[0]).toMatchObject({ status: 'done', claudeAccount: 'main' })
    expect(r.seen!.env.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(r.seen!.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('fake-first-token')
    for (const p of [join(c.user, '.claude', '.credentials.json'), join(c.user, '.claude.json'), join(c.second.dir!, '.credentials.json')]) expect([p, closes(r.seen!.settings, p), opens(r.seen!.settings, p)]).toEqual([p, true, false])
  })

  test('a first account kept in a folder of its own is closed to a job on the second', async () => {
    const c = computer()
    const own = join(c.user, 'my-claude')
    mkdirSync(own)
    setPrimaryAccount(c.home, c.second.id)
    const r = await run(c, {}, { env: { CLAUDE_CONFIG_DIR: own } })
    expect(r.seen!.env.CLAUDE_CONFIG_DIR).toBe(c.second.dir!)
    expect(closes(r.seen!.settings, join(own, '.credentials.json'))).toBe(true)
  })

  test('a job that runs stays on the account it started with; the next one gets the owner\'s choice', async () => {
    const c = computer()
    const first = await run(c, {}, { during: () => { setPrimaryAccount(c.home, c.second.id) } })
    expect(primaryAccount(c.home).id).toBe(c.second.id)
    expect(first.ended[0]).toMatchObject({ status: 'done', claudeAccount: 'main' })
    expect(first.seen!.env.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect((await run(c)).ended[0]).toMatchObject({ claudeAccount: 'second' })
  })

  test('a computer with one account says nothing about accounts', async () => {
    const c = computer()
    rmSync(join(c.home, 'claude-accounts.json'))
    const r = await run(c)
    expect(r.ended[0]).not.toHaveProperty('claudeAccount')
    expect(r.steps.filter(s => s.includes('account'))).toEqual([])
  })
})

describe('a job that cannot have its account', () => {
  test('does not start on another one: it fails and says why', async () => {
    const c = computer()
    setPrimaryAccount(c.home, c.second.id)
    rmSync(c.second.dir!, { recursive: true })
    const gone = await run(c)
    expect(gone.seen).toBeNull()
    expect(gone.ended).toMatchObject([{ status: 'failed', result: expect.stringContaining('folder of the Claude account second is missing') }])
    writeFileSync(join(c.home, 'claude-accounts.json'), '{')
    expect((await run(c)).ended).toMatchObject([{ status: 'failed', result: expect.stringContaining('damaged') }])
  })
})

describe('the record', () => {
  const ended = (claudeAccount: unknown) => {
    const got = claimJob(newJob({ id: 'j-record001', worker: 'demo-linux', prompt: 'x' }, 0), 'demo-linux', 'hash', 1)
    if (!got.ok) throw new Error(got.error)
    const r = finish(got.job, 'demo-linux', { status: 'done', result: 'ok', billing: 'plan', claudeAccount }, 2)
    if (!r.ok) throw new Error(r.error)
    return r.job
  }
  test('keeps the account\'s name, and only a name', () => {
    expect(ended('second').claudeAccount).toBe('second')
    expect(harnessBillingLabel(ended('second'))).toBe('Claude Code · plan · account second')
    for (const bad of [undefined, 7, '', 'x'.repeat(25), 'person@example.com', '<b>x</b>', 'a\nb']) expect(ended(bad)).not.toHaveProperty('claudeAccount')
  })
})

const FORK = '0f0e0d0c-0000-4000-8000-000000000001'
function cloneRig(c: Computer, declared: Record<string, string> = {}) {
  const tiers: unknown[][] = []
  const agentDir = join(c.home, 'agents', 'helperbot')
  mkdirSync(join(agentDir, 'backlog'), { recursive: true })
  writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const envs: string[] = []
  const live = new Set<string>()
  const tmux: InstanceTmux = {
    has: async s => live.has(s), kill: async s => live.delete(s), type: async () => true,
    start: async (s, o) => { live.add(s); envs.push(readFileSync(o.command.find(x => x.endsWith('.env'))!, 'utf8')); return true },
  }
  let n = 0
  const svc = createInstanceService({
    home: c.home, tmux, pickTier: async (...a) => { tiers.push(a); return { ok: true, harness: 'claude', model: null } as never }, mail: { send: async () => {}, replies: async () => [] }, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    env: { HOME: c.user, PATH: '/usr/bin:/bin', CLAUDE_CODE_OAUTH_TOKEN: 'fake-first-token' },
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude', declared } : null), brainHead: async () => '3b18e42c0ffee',
  })
  const start = async (extra: object = {}) => { const r = await svc.start({ agent: 'helperbot', task: 'sort the notes', ...extra }); if (!r.ok) throw new Error(r.error); return { inst: r.instance, env: envs.at(-1)! } }
  /** Its first reply came: the record has its session, and its account's folder the transcript. */
  const talked = (jobId: string, folder: string) => {
    const f = join(c.home, 'jobs', `${jobId}.json`)
    const j = JSON.parse(readFileSync(f, 'utf8'))
    writeFileSync(f, JSON.stringify({ ...j, clone: { ...j.clone, sessionId: FORK } }))
    const talk = join(folder, 'projects', agentDir.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(talk, { recursive: true })
    writeFileSync(join(talk, `${FORK}.jsonl`), '')
  }
  return { svc, agentDir, start, talked, live, tiers }
}

describe('a clone on this computer', () => {
  test('a new one uses the account in use, and its record says so; a switch does not move it', async () => {
    const c = computer()
    const r = cloneRig(c)
    const before = await r.start()
    expect(before.inst.claudeAccount).toEqual({ id: 'first', name: 'main' })
    expect(before.env).not.toContain('CLAUDE_CONFIG_DIR')
    expect(before.env).toContain('fake-first-token')
    setPrimaryAccount(c.home, c.second.id)
    const after = await r.start()
    expect(after.inst.claudeAccount).toEqual({ id: c.second.id, name: 'second' })
    expect(after.env).toContain(`export CLAUDE_CONFIG_DIR='${c.second.dir}'`)
    expect(after.env).not.toContain('fake-first-token')
    expect(JSON.parse(readFileSync(join(c.home, 'jobs', `${after.inst.job}.json`), 'utf8')).claudeAccount).toBe('second')
    expect((await r.svc.get(before.inst.id))?.claudeAccount?.name).toBe('main')
  })

  test('one that carries on a conversation runs where the conversation is', async () => {
    const c = computer()
    const r = cloneRig(c)
    const talk = join(c.user, '.claude', 'projects', r.agentDir.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(talk, { recursive: true })
    writeFileSync(join(talk, `${FORK}.jsonl`), '')
    setPrimaryAccount(c.home, c.second.id)
    expect((await r.start({ forkSession: FORK })).inst.claudeAccount?.name).toBe('main')
  })

  test('a restarted one stays on its account, with its conversation, and that account\'s plan is what counts', async () => {
    const c = computer()
    const r = cloneRig(c)
    setPrimaryAccount(c.home, c.second.id)
    const old = await r.start({ tier: 'small' })
    r.talked(old.inst.job!, c.second.dir!)
    setPrimaryAccount(c.home, 'first')
    const again = await r.svc.restart(old.inst.id)
    expect(again).toMatchObject({ ok: true, forked: true, instance: { claudeAccount: { id: c.second.id } } })
    expect(r.tiers).toEqual([['small', undefined, undefined], ['small', 'claude', c.second.id]])
  })

  test('one whose account is off the list is not restarted, and goes on running', async () => {
    for (const third of [false, true]) {
      const c = computer()
      const r = cloneRig(c)
      if (third) addClaudeAccount(c.home, 'third')
      setPrimaryAccount(c.home, c.second.id)
      const old = await r.start()
      r.talked(old.inst.job!, c.second.dir!)
      setPrimaryAccount(c.home, 'first')
      removeClaudeAccount(c.home, c.second.id)
      const sessions = [...r.live]
      const refused = await r.svc.restart(old.inst.id)
      expect(refused).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('still runs') })
      expect(await r.svc.get(old.inst.id)).toMatchObject({ state: 'running' })
      expect(await r.svc.get(old.inst.id)).not.toHaveProperty('restartedAs')
      expect([...r.live]).toEqual(sessions)
      await expect(accountForClone({ home: c.home, env: { HOME: c.user }, declared: {}, agentDir: r.agentDir, forkSession: FORK, accountId: c.second.id })).rejects.toThrow('not on this computer\'s list')
    }
  })

  test('an agent that signs in its own way keeps it', async () => {
    const c = computer()
    setPrimaryAccount(c.home, c.second.id)
    for (const declared of [{ CLAUDE_CODE_OAUTH_TOKEN: 'fake-own' }, { BOT_PROVIDER: 'ollama' }, { BOT_CLAUDE_CONFIG_DIR: '/x' }, { ANTHROPIC_API_KEY: 'fake-key' }]) {
      expect([declared, await accountForClone({ home: c.home, env: { HOME: c.user }, declared, agentDir: c.user })]).toEqual([declared, null])
    }
  })

  test('the owner\'s own rules stand in the added folder; nothing of a sign-in does', () => {
    const c = computer()
    const first = join(c.user, '.claude', 'settings.json')
    writeFileSync(first, JSON.stringify({ permissions: { deny: ['Bash(rm:*)'] }, hooks: { Stop: [] }, model: 'opus', env: { ANTHROPIC_API_KEY: 'fake' }, apiKeyHelper: '/x', forceLoginMethod: 'console' }))
    writeFileSync(join(c.user, '.claude', 'CLAUDE.md'), 'Be brief.\n')
    writeFileSync(join(c.second.dir!, '.claude.json'), '{"theme":"light","projects":{"/other":{"hasTrustDialogAccepted":true}}}')
    prepareCloneFolder(c.second.dir!, { HOME: c.user }, c.user)
    const read = (f: string) => JSON.parse(readFileSync(join(c.second.dir!, f), 'utf8'))
    expect(read('settings.json')).toEqual({ permissions: { deny: ['Bash(rm:*)'] }, hooks: { Stop: [] }, model: 'opus' })
    expect(readFileSync(join(c.second.dir!, 'CLAUDE.md'), 'utf8')).toBe('Be brief.\n')
    expect(read('.claude.json')).toEqual({ theme: 'light', hasCompletedOnboarding: true, projects: { '/other': { hasTrustDialogAccepted: true }, [c.user]: { hasTrustDialogAccepted: true } } })
    expect(readFileSync(join(c.second.dir!, '.credentials.json'), 'utf8')).toContain('second-secret')
    // Rules that cannot be read stop the clone: it never runs with fewer than its agent.
    writeFileSync(first, '{')
    expect(() => prepareCloneFolder(c.second.dir!, { HOME: c.user }, c.user)).toThrow('a clone does not start without it')
  })
})

describe('what still uses an account', () => {
  test('an open clone, until it ends', async () => {
    const c = computer()
    const r = cloneRig(c)
    await r.start()
    setPrimaryAccount(c.home, c.second.id)
    const { inst } = await r.start()
    expect((await claudeAccountUsers(c.home))[c.second.id]).toEqual([`clone ${inst.id} of helperbot (sort the notes)`])
    await r.svc.end(inst.id, { owner: true })
    expect(await claudeAccountUsers(c.home)).not.toHaveProperty(c.second.id)
  })

  test('a running job, until it ends; one whose runner is gone does not count', async () => {
    const c = computer()
    setPrimaryAccount(c.home, c.second.id)
    let during: Promise<Record<string, string[]>> | undefined
    await run(c, { id: 'j-inuse0001' }, { during: () => { during = claudeAccountUsers(c.home) } })
    expect(await during).toEqual({ [c.second.id]: ['job j-inuse0001'] })
    expect(await claudeAccountUsers(c.home)).toEqual({})
    const gone = Bun.spawnSync(['/usr/bin/true']).pid
    writeFileSync(join(c.home, 'worker', 'run', 'j-crashed01.account'), JSON.stringify({ account: c.second.id, pid: gone }))
    expect(await claudeAccountUsers(c.home)).toEqual({})
  })
})

test('the queue\'s weekly stop reads the account its jobs here run on; not known stays not known', async () => {
  const c = computer()
  mkdirSync(join(c.home, 'cache'))
  writeFileSync(join(c.home, 'cache', 'plan-limits.json'), JSON.stringify(normalizeUsage({ seven_day: { utilization: 97 } }, 'Max')))
  const bin = join(c.user, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
const usage = process.env.CLAUDE_CONFIG_DIR + '/usage.json'
process.stdin.on('data', d => { for (const l of String(d).trim().split('\\n')) { const r = JSON.parse(l); console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: fs.existsSync(usage) ? JSON.parse(fs.readFileSync(usage, 'utf8')) : {} } })) } })
`, { mode: 0o755 })
  const third = addClaudeAccount(c.home, 'third')
  writeFileSync(join(c.second.dir!, 'usage.json'), JSON.stringify({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 50 }, seven_day: { utilization: 12 } } }))
  const queue = localWorkQueue({ seeyouraiHome: c.home, jobs: createJobService({ home: c.home, authDirPath: authDir(c.home), botDir: async () => null }), identify: async () => null })
  const before = { PATH: process.env.PATH, box: process.env.SEEYOURAI_TEST_SANDBOX }
  process.env.PATH = `${bin}:/usr/bin:/bin`
  delete process.env.SEEYOURAI_TEST_SANDBOX
  try {
    expect((await queue.status()).plan).toBe(97)
    setPrimaryAccount(c.home, c.second.id)
    expect((await queue.status()).plan).toBe(12)
    setPrimaryAccount(c.home, third.id)
    expect((await queue.status()).plan).toBeNull()
  } finally {
    process.env.PATH = before.PATH
    if (before.box !== undefined) process.env.SEEYOURAI_TEST_SANDBOX = before.box
  }
})

const INFO: WorkerInfo = {
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000,
}
const OWNER = { access: 'full', via: 'session', scope: 'owner', signIn: true }

describe('the owner switches a worker\'s account from the main computer', () => {
  async function primary() {
    const home = realpathSync(mkdtempSync('claude-primary-'))
    homes.push(home)
    const dir = authDir(home)
    const inv = await createInvite(dir, 'demo-linux')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const commands = createWorkerCommandService({ home, authDirPath: dir, log: () => {} })
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const ask = async (account: unknown, ctx: object = OWNER) => {
      const req = new Request('http://127.0.0.1:4300/api/workers/demo-linux/claude-account', { method: 'POST', body: JSON.stringify({ account }) })
      return (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands: commands, log: () => {} }))!
    }
    const change = async (c: unknown, ctx: object = OWNER) => {
      const req = new Request('http://127.0.0.1:4300/api/workers/demo-linux/claude-accounts', { method: 'POST', body: JSON.stringify(c) })
      return (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands: commands, log: () => {} }))!
    }
    return { commands, ask, change, token: got.worker.tokenHash }
  }

  test('only the owner\'s signed-in session, and only a worker that knows it', async () => {
    const p = await primary()
    try {
      expect((await p.ask('a-00000001')).status).toBe(409) // never reported
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: ['inspect'] }, p.token)
      const old = await p.ask('a-00000001')
      expect([old.status, (await old.json() as { error: string }).error]).toEqual([409, 'demo-linux is on an older release (v2026.12.1) that holds one Claude account. Update it first: seeyourai worker update demo-linux'])
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: ['inspect', 'claude-account'] }, p.token)
      for (const ctx of [{ access: 'full', via: 'loopback', signIn: true }, { access: 'full', via: 'perimeter', signIn: false }, { ...OWNER, signIn: false }, { ...OWNER, scope: 'full' }, { access: 'host', via: 'host', signIn: true }, { via: 'worker', signIn: true }]) expect((await p.ask('a-00000001', ctx)).status).toBe(403)
      expect(await p.commands.claimNext('demo-linux', p.token, 0)).toBeNull()
      for (const bad of [undefined, 7, '/etc', 'a-1']) expect((await p.ask(bad)).status).toBe(400)
      expect((await p.ask('a-00000001')).status).toBe(202)
      const offer = (await p.commands.claimNext('demo-linux', p.token, 0))!
      expect(offer).toMatchObject({ kind: 'claude-account', account: 'a-00000001' })
      // The worker must bring back exactly what was asked.
      expect(await p.commands.authorize('demo-linux', p.token, { id: offer.id, kind: 'claude-account', account: 'first' }, offer.deliveryNonce!)).toBe(false)
      expect(await p.commands.authorize('demo-linux', p.token, { id: offer.id, kind: 'claude-account', account: 'a-00000001' }, offer.deliveryNonce!)).toBe(true)
    } finally { p.commands.close() }
  })

  test('any other change to its list: the same door, only to a release that knows it, and brought back exactly as asked', async () => {
    const p = await primary()
    const change = { do: 'order', ids: ['a-00000001', 'first'] }
    try {
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: ['inspect', 'claude-account'] }, p.token)
      const old = await p.change(change)
      expect([old.status, (await old.json() as { error: string }).error]).toEqual([409, 'demo-linux is on an older release (v2026.12.1): from here you can only choose the account it uses first. Update it first: seeyourai worker update demo-linux'])
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: ['inspect', 'claude-account', 'claude-accounts'] }, p.token)
      for (const ctx of [{ access: 'full', via: 'loopback', signIn: true }, { ...OWNER, signIn: false }, { ...OWNER, scope: 'full' }, { access: 'host', via: 'host', signIn: true }, { via: 'worker', signIn: true }]) expect((await p.change(change, ctx)).status).toBe(403)
      for (const bad of [{}, { do: 'order', ids: ['/etc'] }, { do: 'remove', id: 'first' }]) expect((await p.change(bad)).status).toBe(400)
      expect(await p.commands.claimNext('demo-linux', p.token, 0)).toBeNull()
      expect((await p.change(change)).status).toBe(202)
      const offer = (await p.commands.claimNext('demo-linux', p.token, 0))!
      expect(offer).toMatchObject({ kind: 'claude-accounts', change })
      const back = (ids: string[]) => p.commands.authorize('demo-linux', p.token, { id: offer.id, kind: 'claude-accounts', change: { do: 'order', ids } }, offer.deliveryNonce!)
      expect(await back(['first', 'a-00000001'])).toBe(false)
      expect(await back(change.ids)).toBe(true)
    } finally { p.commands.close() }
  })

  test('the command: its account is checked and signed', () => {
    expect(parseCommandSpec({ kind: 'claude-account', account: 'first' })).toEqual({ kind: 'claude-account', account: 'first' })
    for (const bad of [{ kind: 'claude-account' }, { kind: 'claude-account', account: '../x' }, { kind: 'claude-account', account: 'first', agent: 'helperbot' }]) expect(parseCommandSpec(bad)).toBeNull()
    const proof = (account: string) => commandProof('e', 'n', { id: 'c-0000000000', kind: 'claude-account', account }, 'd')
    expect(proof('first')).not.toBe(proof('a-00000001'))
    expect(describeCommand({ kind: 'claude-account', account: 'first' })).toBe('claude-account first')
  })

  test('a report carries the accounts; a bad list is left out and the rest still reads', () => {
    const accounts = [{ id: 'first', name: 'main', first: true, primary: true, signedIn: true, plan: 'Max', usage: null }]
    expect(parseWorkerInfo({ ...INFO, claudeAccounts: accounts })?.claudeAccounts).toEqual(accounts as never)
    const bad = parseWorkerInfo({ ...INFO, claudeAccounts: [{ id: 1 }] })
    expect(bad?.version).toBe('2026.12.1')
    expect(bad).not.toHaveProperty('claudeAccounts')
  })

  test('the worker switches when its primary confirms the command, and not otherwise', async () => {
    const c = computer()
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    mkdirSync(join(c.home, 'worker'), { recursive: true })
    writeFileSync(primaryPath(c.home), JSON.stringify({ url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }))
    const file = (await loadPrimary(c.home))!
    const node = (nodeId: string, ip: string) => ({ nodeId, userId: 'u1', tagged: false, name: nodeId, hostname: nodeId, ips: [ip] })
    const tell = async (claim: WorkerCommandClaim, confirm: boolean) => {
      const finished: { ok: boolean; error?: string }[] = []
      await runManagementCommand(claim, 'a'.repeat(32), file, {
        home: c.home, userHome: c.user, env: {}, botDirs: [], pause: async () => {}, bins: { claude: null }, manage: { collectInfo: async () => INFO }, costBuckets: async () => ({}),
        tailnet: { whois: async () => node('np', '127.0.0.1'), status: async () => ({ self: node('nw', '100.64.0.2'), peers: [node('np', '127.0.0.1')] }) },
        fetch: async (url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'))
          if (url.endsWith('/finish')) { finished.push(body); return Response.json({ ok: true }) }
          if (url.endsWith('/info')) return Response.json({ ok: true })
          return confirm ? Response.json({ proof: commandProof(await digest(file.token), body.nonce, body.command, body.deliveryNonce) }) : Response.json({ error: 'no such command' }, { status: 404 })
        },
      }, () => {})
      return finished
    }
    const claim: WorkerCommandClaim = { id: 'c-0000000001', kind: 'claude-account', account: c.second.id }
    expect(await tell(claim, false)).toMatchObject([{ ok: false, error: 'authorization_failed' }])
    expect(primaryAccount(c.home).id).toBe('first')
    expect(await tell(claim, true)).toMatchObject([{ ok: true }])
    expect(primaryAccount(c.home).id).toBe(c.second.id)
    expect(await tell({ ...claim, account: 'a-ffffffff' }, true)).toMatchObject([{ ok: false, error: 'claude_account_unknown' }])
    // And any other change to the list.
    const other = (change: ClaudeAccountChange, confirm = true) => tell({ id: 'c-0000000002', kind: 'claude-accounts', change }, confirm)
    expect(await other({ do: 'off', id: c.second.id }, false)).toMatchObject([{ ok: false, error: 'authorization_failed' }])
    expect(primaryAccount(c.home).id).toBe(c.second.id)
    expect(await other({ do: 'off', id: c.second.id })).toMatchObject([{ ok: true }])
    expect(primaryAccount(c.home).id).toBe('first')
    expect(await other({ do: 'order', ids: ['first', 'a-ffffffff'] })).toMatchObject([{ ok: false, error: 'claude_account_changed' }])
    expect(await other({ do: 'name', id: c.second.id, name: 'person@example.com' })).toMatchObject([{ ok: false, error: 'claude_account_name' }])
  })
})
