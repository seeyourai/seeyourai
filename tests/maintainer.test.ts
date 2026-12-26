// The Steward (docs/STEWARD.md): made once per install, owner only, and settings changed by a
// proposal the owner taps Yes on. Real files in a temp home; createBot runs for real against a stub
// harness folder (as tests/bot-new.test.ts does), nothing is started.

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { mkdtempSync } from './tmp'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { findTemplate, templateNames } from '../src/new-agent/templates.ts'
import { installDefaultsLaunchCmd, inheritsPermissionMode } from '../src/agent-settings/install-defaults.ts'
import { configSet, configUnset } from '../src/agents/declaration.ts'
import { setPermissions } from '../src/agent-settings/permissions.ts'
import { applyChange } from '../src/agents/fleet-change.ts'
import { withFlagValue } from '../src/agent-settings/command.ts'
import {
  maintainerCmdLoosens, maintainerLaunchCmd, maintainerDeny, MAINTAINER_ALLOW, MAINTAINER_READ_ALLOW, MAINTAINER_FIND_DENY, maintainerNameFor, maintainerSettingsJson,
  maintainerWriteRefusal, actsOnItsOwn, HOST_POINTER, HOST_SECTION, HOST_STEPS,
} from '../src/host/role.ts'
import { provisionHostRule } from '../src/commands/bot-folder.ts'
import { harnessRulesBlocks, HOST_RULE_TEXT } from '../src/lib/bot/managed-rules.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { sessionOf } from '../src/agents/roster.ts'
import { maintainerOf, readMaintainerRecord } from '../src/host/store.ts'
import { createBot, type NewBotDeps, type NewBotRequest } from '../src/new-agent/make.ts'
import {
  ensureMaintainer, stewardOnSignIn, inJobOrCopy, hostSwitchState, setHostSwitch, migrateHostInstructions, MAINTAINER_ALLOW_ADDED, MAINTAINER_DENY_ADDED, refreshMaintainerSettings,
  repairMaintainerLaunch, repairMaintainerLaunchFile, type EnsureDeps,
} from '../src/host/make.ts'
import { actsEnabled, doNow, changeText, propose, PROPOSAL_TTL_MS, PROPOSALS_FILE, proposalCard, readProposals, settleProposal } from '../src/host/proposals.ts'
import { readDefaults, writeDefaults } from '../src/agent-settings/install-defaults.ts'
import { readThread } from '../src/chat/store.ts'
import { STEWARD_GREETING, stewardMadeText } from '../src/host/view.ts'
import { brainBeingCloned } from '../src/brain/brain-root.ts'
import { setBrainFolder } from '../src/brain-care/folder.ts'
import { gatherActivity } from '../src/commands/activity.ts'
import { setupSteps } from '../src/cli/setup-cli.ts'
import { personAgentsNow, resolvePersonAgents } from '../src/access/people.ts'
import { readBotNames } from '../src/agents/username.ts'
import { leadNamed, setLeadBot } from '../src/agents/lead.ts'
import { mailSetup } from '../src/mail/setup.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { createAppApi } from '../src/commands/app-api.ts'
import { createAppToken } from '../src/access/app-tokens.ts'
import { authDir } from '../src/access/auth-store.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { parseAction, parseSets } from '../src/cli/maintainer-cli.ts'
import { readDecisions, sweepTrash } from '../src/host/actions.ts'
import type { RouteCtx } from '../src/access/require.ts'
import type { LifecycleDeps } from '../src/session/lifecycle.ts'

let root: string
let home: string
let bh: string
let harness: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-maint-')))
  home = join(root, 'home')
  bh = join(home, '.seeyourai')
  harness = join(root, 'harness')
  for (const d of [join(bh, 'bots'), join(harness, 'src', 'commands'), join(harness, 'channels', 'web'), join(harness, 'channels', 'mail')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(harness, 'src', 'commands', 'inject.ts'), '')
  for (const c of ['web', 'mail']) writeFileSync(join(harness, 'channels', c, 'server.ts'), '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** An ordinary agent, declared by hand. */
function agent(name = 'helperbot', extra = ''): void {
  const dir = join(home, 'agents', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_ID=bot_${name.padEnd(32, '0').slice(0, 32).replace(/[^a-z0-9]/g, '0')}\nBOT_DIR=${dir}\nBOT_CMD='claude'\n${extra}`)
}

const newBotDeps: Partial<NewBotDeps> = { hasSession: async () => false, which: () => null, ready: { which: () => '/usr/bin/claude', path: async () => null } }
const started: { name: string; service: boolean }[] = []
const ensure = (over: Partial<EnsureDeps> = {}) => ensureMaintainer({
  seeyouraiHome: bh, harnessDir: harness, home, newBotDeps,
  bringUp: async (name, service) => { started.push({ name, service }); return { did: [`started ${name}`] } },
  ...over,
})
/** The owner's setting "Act on its own", turned on for the Steward (the owner's own write). */
const actsOff = async (): Promise<void> => { await configSet(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS', 'off', true) }
const envOf = (name: string) => parseEnvFile(readFileSync(join(bh, 'bots', `${name}.env`), 'utf8'))

describe('made by itself once Claude is signed in', () => {
  const login = (state: 'ok' | 'fail' | 'unknown') => async () => ({ id: 'login', label: 'Claude login', state, required: true, detail: '' }) as never
  const auto = (over: Partial<Parameters<typeof stewardOnSignIn>[0]> = {}) => stewardOnSignIn({
    seeyouraiHome: bh, harnessDir: harness, home, newBotDeps, env: {}, signedIn: login('ok'),
    bringUp: async name => { started.push({ name, service: false }); return { did: [] } },
    ...over,
  })
  // Where the brain lives is settled here; what happens before that is the next describe.
  beforeEach(() => writeFileSync(join(bh, 'config'), `BRAIN_ROOT=${join(bh, 'brain')}\n`))
  const said = async (): Promise<string[]> => (await readThread(bh, 'steward', 'voice')).map(m => `${m.direction}: ${m.text}`)

  test('with no other agent, with its fixed first message in its chat; calls that overlap or repeat make one, and say it once', async () => {
    started.length = 0
    const run = auto()
    const [a, b] = await Promise.all([run(), run()])
    expect(a).toMatchObject({ made: true, name: 'steward' })
    expect(b).toEqual(a)
    expect(await run()).toMatchObject({ made: false, why: 'exists' })
    expect(await auto()()).toMatchObject({ made: false, why: 'exists' })
    expect(started.map(s => s.name)).toEqual(['steward'])
    expect(readBotNames(bh).map(x => x.name)).toEqual(['steward'])
    expect(await said()).toEqual([`out: ${STEWARD_GREETING}`])
  })

  test('never while signed out or unknown', async () => {
    for (const state of ['fail', 'unknown'] as const) expect(await auto({ signedIn: login(state) })()).toBeNull()
    expect(await auto({ signedIn: async () => { throw new Error('no answer') } })()).toBeNull()
    expect(readBotNames(bh)).toEqual([])
  })

  test('never in a job, a clone or a test home', async () => {
    for (const env of [{ SEEYOURAI_JOB: 'j-example' }, { SEEYOURAI_INSTANCE: 'i-example' }, { SEEYOURAI_TEST_SANDBOX: '1' }]) expect(await auto({ env })()).toBeNull()
    expect(inJobOrCopy({ SEEYOURAI_JOB: 'j-example' })).toBe(true)
    expect(inJobOrCopy({})).toBe(false)
    expect(readBotNames(bh)).toEqual([])
  })

  test('never once it was removed', async () => {
    await auto()()
    rmSync(join(bh, 'bots', 'steward.env'))
    expect(await auto()()).toMatchObject({ made: false, why: 'removed' })
    expect(readBotNames(bh)).toEqual([])
  })

  test('never when it is turned off', async () => {
    await setHostSwitch(false, { seeyouraiHome: bh, harnessDir: harness })
    expect(await auto()()).toMatchObject({ made: false, why: 'off' })
    expect(readBotNames(bh)).toEqual([])
  })

  test('never on a computer of locked-down agents only, unless the owner turns it on', async () => {
    agent('kidbot', 'PROVISIONED=1\n')
    expect(await auto()()).toMatchObject({ made: false, why: 'restricted' })
    expect(await ensure()).toMatchObject({ made: false, why: 'restricted' })
    expect(maintainerOf(bh)).toBeNull()
    const r = await setHostSwitch(true, { seeyouraiHome: bh, harnessDir: harness, home, newBotDeps })
    expect(r.result).toMatchObject({ made: true })
  })

  test('the first own agent made after it still becomes the lead', async () => {
    await auto()()
    await createBot({ name: 'helperbot', where: 'new', purpose: 'Helps.', provider: 'claude', consent: true, service: false }, { shortcut: null, ...newBotDeps, seeyouraiHome: bh, harnessDir: harness, home })
    expect(leadNamed(bh)).toBe('helperbot')
  })

  test('one locked-down agent beside an ordinary one does not stop it', async () => {
    agent('kidbot', 'PROVISIONED=1\n')
    agent()
    expect(await auto()()).toMatchObject({ made: true })
  })

  test('a chat that already has messages is not greeted again', async () => {
    await auto()()
    rmSync(join(bh, 'bots', 'steward.env'))
    await setHostSwitch(true, { seeyouraiHome: bh, harnessDir: harness, home, newBotDeps: { ...newBotDeps, signedIn: login('ok') } })
    expect(await said()).toEqual([`out: ${STEWARD_GREETING}`])
  })
})

describe('not before the place of the brain is settled', () => {
  const brain = () => join(bh, 'brain')
  const steward = () => maintainerOf(bh)?.name ?? null
  const stewardDir = () => realpathSync(envOf('steward').BOT_DIR!)
  let signedIn: boolean
  let log: string[]
  let sessions: Set<string>
  beforeEach(() => { signedIn = true; log = []; sessions = new Set(); mkdirSync(join(root, 'services'), { recursive: true }) })

  /** The dashboard's own way in, as cli/dashboard.ts makes it. */
  const dashboard = () => stewardOnSignIn({
    seeyouraiHome: bh, harnessDir: harness, home, newBotDeps, env: {}, say: l => { log.push(l) },
    signedIn: async () => ({ id: 'login', label: 'Claude login', state: signedIn ? 'ok' : 'fail', required: true, detail: '' }) as never,
    bringUp: async () => ({ did: [] }),
  })
  /** The dashboard's routes, with a `claude` that says whether it is signed in; `seen` is what a page's sign-in or brain step sets off. */
  function pages(seen?: () => void) {
    const lifecycle = {
      platform: 'linux', serviceDir: join(root, 'services'), home, exec: async () => ({ code: 3, stdout: 'inactive', stderr: '' }),
      hasSession: async (s: string) => sessions.has(s), killSession: async (s: string) => sessions.delete(s), newSession: async (s: string) => { sessions.add(s); return true },
      currentSession: async () => null, sessionHome: async () => null, tmuxAvailable: () => true, sleep: async () => {}, env: {},
      ready: { which: () => '/usr/bin/claude', path: async () => null },
    } as unknown as LifecycleDeps
    const machine = {
      which: (b: string) => `/usr/bin/${b}`, newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null,
      unitPath: () => join(root, 'none'), env: {}, home,
      exec: async (cmd: string[]) => cmd.join(' ').endsWith('auth status') ? { code: signedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn: signedIn }), stderr: '' } : { code: 1, stdout: '', stderr: '' },
    } as never
    const route = webRoute({
      seeyouraiHome: bh, harnessDir: harness, port: 45124, hasSession: async s => sessions.has(s), onSignedIn: seen,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      botAdmin: { timeUp: () => new Promise(() => {}), lifecycle, machine, create: { home, ...newBotDeps } },
    })
    return async (method: string, path: string, body?: object, ctx: RouteCtx = { access: 'full', via: 'session', scope: 'owner', profile: 'locked', signIn: true, proofAt: Date.now() }) => {
      const res = await route(new Request(`http://demo-host:45124${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), ctx)
      return { status: res?.status, body: (await res?.json()) as any }
    }
  }
  /** A page's sign-in or brain step sets the dashboard's way in off, and forgets it; here it can be waited for. */
  function wired() {
    const run = dashboard()
    let last: Promise<unknown> = Promise.resolve()
    return { run, call: pages(() => { last = run() }), settled: () => last }
  }

  test('signed in first, then a brain cloned into the default folder: the folder is still free, and the Steward is made in the clone', async () => {
    const { run } = wired()
    expect(await run()).toEqual({ made: false, why: 'brain' })
    expect(existsSync(brain())).toBe(false)
    await setBrainFolder(bh, brain(), { repo: 'https://example.com/demo/brain.git', env: {}, clone: async (_r, dir) => { mkdirSync(join(dir, 'boards'), { recursive: true }); return true } })
    expect(await run()).toMatchObject({ made: true, name: 'steward' })
    expect(stewardDir().startsWith(brain())).toBe(true)
  })

  test('signed in first, then another folder on the setup page: made there at once, nothing left in the default one', async () => {
    const { run, call, settled } = wired()
    await run()
    const other = join(home, 'my-brain')
    expect((await call('POST', '/api/brain-folder', { path: other, create: true })).status).toBe(200)
    await settled()
    expect(steward()).toBe('steward')
    expect(stewardDir().startsWith(other)).toBe(true)
    expect(existsSync(brain())).toBe(false)
  })

  test('the default folder confirmed: made at once; a refused choice settles nothing', async () => {
    const { run, call, settled } = wired()
    await run()
    expect((await call('POST', '/api/brain-folder', { path: 'not/a/full/path' })).status).toBe(400)
    await settled()
    expect(steward()).toBeNull()
    expect((await call('POST', '/api/brain-folder', { path: brain(), create: true })).status).toBe(200)
    await settled()
    expect(steward()).toBe('steward')
  })

  test('the brain step skipped: the welcome still offers it, and hello settles the default folder and makes it', async () => {
    const { run, call } = wired()
    await run()
    expect((await call('GET', '/api/machine')).body.steward).toBe(true)
    expect(steward()).toBeNull()
    expect(await call('POST', '/api/maintainer/hello', {})).toMatchObject({ status: 200, body: { ok: true, maintainer: 'steward' } })
    expect(stewardDir().startsWith(brain())).toBe(true)
    expect(readFileSync(join(bh, 'config'), 'utf8')).toContain(`BRAIN_ROOT=${brain()}`)
    // Again (a second tap): the same one.
    expect((await call('POST', '/api/maintainer/hello', {})).body.maintainer).toBe('steward')
    expect(readBotNames(bh)).toHaveLength(1)
  })

  test('hello while a brain is being cloned waits for it: nothing is made in the clone, and a failed clone leaves the way open', async () => {
    const { call } = wired()
    const hello = async () => (await call('POST', '/api/maintainer/hello', {})).body
    for (const works of [false, true]) {
      const other = join(bh, '..', `${basename(bh)}-brain-${works}`)
      const said: unknown[] = []
      const cloning = setBrainFolder(bh, works ? other : brain(), { repo: 'https://example.com/demo/brain.git', env: {}, clone: async (_r, dir) => {
        mkdirSync(join(dir, 'boards'), { recursive: true })
        said.push(await hello())
        await expect(setBrainFolder(bh, other, { create: true, env: {} })).rejects.toThrow('being cloned')
        return works
      } })
      if (works) await cloning
      else await expect(cloning).rejects.toThrow('Could not clone')
      expect(said).toEqual([{ ok: true, maintainer: null, why: 'busy' }])
      expect(steward()).toBeNull()
      if (!works) { expect(existsSync(brain())).toBe(false); continue }
      expect((await hello()).maintainer).toBe('steward')
      expect(stewardDir().startsWith(other)).toBe(true)
      rmSync(other, { recursive: true, force: true })
    }
    // A mark left by a program that is gone counts for nothing.
    writeFileSync(join(bh, '.brain-cloning'), '999999999')
    expect(brainBeingCloned(bh)).toBe(false)
  })

  test('hello while signed out, or with the Steward off, makes and settles nothing and says which', async () => {
    signedIn = false
    const { call } = wired()
    expect((await call('POST', '/api/maintainer/hello', {})).body).toEqual({ ok: true, maintainer: null, why: 'no-agents' })
    expect(existsSync(join(bh, 'config'))).toBe(false)
    writeFileSync(join(bh, 'config'), 'MAINTAINER=off\n')
    expect((await call('GET', '/api/machine')).body.steward).toBe(false)
    expect((await call('POST', '/api/maintainer/hello', {})).body).toEqual({ ok: true, maintainer: null, why: 'off' })
  })

  test('hello is as far as making an agent: a no-terminal device may, a chat-only one, a member and another computer may not', async () => {
    expect(classifyRoute('POST', '/api/maintainer/hello')).toBe(classifyRoute('POST', '/api/new-bot'))
    const { call } = wired()
    expect((await call('POST', '/api/maintainer/hello', {}, { access: 'host', via: 'host', signIn: true } as RouteCtx)).status).toBe(403)
    expect((await call('POST', '/api/maintainer/hello', {}, { access: 'full', via: 'session', scope: 'member', person: { id: 'p1', name: 'Friend', agents: [] }, signIn: true } as RouteCtx)).status).toBe(403)
    expect(steward()).toBeNull()
  })

  test('an existing install (an agent, no folder ever chosen): made at the start, its config untouched, and one line in the log', async () => {
    agent()
    const run = dashboard()
    expect(await run()).toMatchObject({ made: true, name: 'steward' })
    expect(existsSync(join(bh, 'config'))).toBe(false)
    await run()
    expect(log).toEqual([stewardMadeText('steward')])
  })

  test('with nothing given to say it with, the line goes to the dashboard\'s own output', async () => {
    agent()
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    try {
      await stewardOnSignIn({ seeyouraiHome: bh, harnessDir: harness, home, newBotDeps, env: {}, signedIn: async () => ({ id: 'login', label: '', state: 'ok', required: true, detail: '' }) as never })()
      expect(write.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('steward: '))).toEqual([`steward: ${stewardMadeText('steward')}\n`])
    } finally { write.mockRestore() }
  })

  test('`seeyourai setup` at a terminal, signed in first: its brain step can still clone into the default folder, then the Steward follows', async () => {
    const run = dashboard()
    await run()
    const answers = ['3', 'https://example.com/demo/brain.git', '', '1']
    const said: string[] = []
    const flags = await setupSteps({
      needs: async () => [], bots: async () => [], signIn: async () => {}, login: { status: async () => ({ installed: true, loggedIn: true }), keychainNote: () => null },
      brain: { home: bh, env: {}, clone: async (_r, dir) => { mkdirSync(join(dir, 'boards'), { recursive: true }); return true } },
    }, { ask: async () => answers.shift()!, say: l => { said.push(l) }, progress: () => {} })
    expect(flags).toEqual(['--provider', 'claude'])
    expect(said.join('\n')).not.toContain('not empty')
    expect(await run()).toMatchObject({ made: true })
    expect(stewardDir().startsWith(brain())).toBe(true)
  })

  test('a removed Steward that was the only agent is made again by the switch, through the route, when Claude is signed in', async () => {
    agent()
    await dashboard()()
    for (const name of ['steward', 'helperbot']) rmSync(join(bh, 'bots', `${name}.env`))
    const { call } = wired()
    const r = await call('POST', '/api/maintainer/switch', { on: true })
    expect(r).toMatchObject({ status: 200, body: { ok: true, state: 'on', maintainer: 'steward' } })
    expect(r.body.lines.join('\n')).not.toContain('not signed in')
  })

  test('the switch on a computer that never had one does not choose the brain folder for the owner', async () => {
    const { call } = wired()
    expect((await call('POST', '/api/maintainer/switch', { on: true })).body).toMatchObject({ maintainer: null, state: 'on' })
    expect(existsSync(brain())).toBe(false)
  })

  test('Activity says once that it arrived, for the one that is here', async () => {
    agent()
    await dashboard()()
    const lines = async (bot?: string) => (await gatherActivity({ seeyouraiHome: bh, hasSession: async () => false, claudeProjectsDir: join(root, 'none'), bot })).events.filter(e => e.text === stewardMadeText('steward'))
    expect(await lines()).toEqual([{ ts: readMaintainerRecord(bh)!.made, bot: 'steward', kind: 'system', text: stewardMadeText('steward') }])
    expect(await lines('helperbot')).toEqual([])
    rmSync(join(bh, 'bots', 'steward.env'))
    expect(await lines()).toEqual([])
  })
})

describe('made once', () => {
  test('no agent yet: nothing is made', async () => {
    expect(await ensure()).toEqual({ made: false, why: 'no-agents' })
    expect(maintainerOf(bh)).toBeNull()
  })

  test('no agent yet, but Claude is signed in: the Steward is the first one; signed out or unknown, nothing is made', async () => {
    for (const state of ['fail', 'unknown', null] as const) {
      expect(await ensure({ newBotDeps: { ...newBotDeps, signedIn: async () => state && { id: 'login', label: 'Claude login', state, required: true, detail: '' } as never } })).toEqual({ made: false, why: 'no-agents' })
    }
    expect(await ensure({ newBotDeps: { ...newBotDeps, signedIn: async () => { throw new Error('no answer') } } })).toEqual({ made: false, why: 'no-agents' })
    started.length = 0
    writeFileSync(join(bh, 'config'), `BRAIN_ROOT=${join(bh, 'brain')}\n`)
    const ok = async () => ({ id: 'login', label: 'Claude login', state: 'ok', required: true, detail: '' }) as never
    expect(await ensure({ newBotDeps: { ...newBotDeps, signedIn: ok } })).toMatchObject({ made: true, name: 'steward' })
    expect(started.map(s => s.name)).toEqual(['steward'])
    expect(await ensure({ newBotDeps: { ...newBotDeps, signedIn: ok } })).toMatchObject({ made: false, why: 'exists' })
  })

  test('made after the first agent, named steward: web chat only, its own permissions, not the lead', async () => {
    agent()
    writeFileSync(join(bh, 'config'), 'DEFAULT_START_AT_LOGIN=on\n')
    started.length = 0
    const r = await ensure()
    expect(r).toMatchObject({ made: true, name: 'steward', clash: null })
    // started like any agent, with the computer's start-at-login default
    expect(started).toEqual([{ name: 'steward', service: true }])
    const env = envOf('steward')
    expect(env.BOT_ROLE).toBe('maintainer')
    expect(env.GIT_SYNC).toBe('off')
    expect(env.BOT_CMD).toContain('server:web')
    expect(env.BOT_CMD).not.toContain('server:mail')
    const dir = env.BOT_DIR!
    const mcp = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers
    expect(Object.keys(mcp)).toEqual(['web'])
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('## How you look after this computer')
    expect(existsSync(join(dir, 'memory', 'this-computer.md'))).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'))).toEqual(JSON.parse(maintainerSettingsJson(bh, home)))
    expect(readMaintainerRecord(bh)).toMatchObject({ name: 'steward', id: env.BOT_ID })
    expect(leadNamed(bh)).toBe('')
  })

  test('running it again makes no second one', async () => {
    agent()
    await ensure()
    expect(await ensure()).toEqual({ made: false, why: 'exists', name: 'steward' })
    expect(readBotNames(bh).filter(b => b.maintainer)).toHaveLength(1)
  })

  test('MAINTAINER=off: none is made', async () => {
    agent()
    writeFileSync(join(bh, 'config'), 'MAINTAINER=off\n')
    expect(await ensure()).toEqual({ made: false, why: 'off' })
    expect(maintainerOf(bh)).toBeNull()
  })

  test('one the owner removed is remembered, and not made again', async () => {
    agent()
    await ensure()
    rmSync(join(bh, 'bots', 'steward.env'))
    expect(await ensure()).toEqual({ made: false, why: 'removed', name: 'steward' })
    expect(maintainerOf(bh)).toBeNull()
  })

  test('an ordinary agent already has the name: steward-2, and it says so; that agent is left alone', async () => {
    agent('steward')
    expect(await ensure()).toMatchObject({ made: true, name: 'steward-2', clash: 'steward' })
    expect(envOf('steward').BOT_ROLE).toBeUndefined()
    expect(envOf('steward-2').BOT_ROLE).toBe('maintainer')
  })

  test('steward and steward-2 both taken: steward-3', async () => {
    agent('steward')
    agent('steward-2')
    expect(await ensure()).toMatchObject({ made: true, name: 'steward-3', clash: 'steward' })
  })

  test('two runs at once make one', async () => {
    agent()
    const rs = await Promise.all([ensure(), ensure()])
    expect(rs.filter(r => r.made)).toHaveLength(1)
    expect(rs.find(r => !r.made)).toMatchObject({ made: false })
    expect(readBotNames(bh).filter(b => b.maintainer)).toHaveLength(1)
  })

  test('the role is never taken from a request; the template is not offered', async () => {
    expect(templateNames()).not.toContain('maintainer')
    expect(typeof findTemplate('steward')).toBe('string')
    agent()
    const r = { id: `bot_${'cd34'.repeat(8)}`, name: 'scout', purpose: 'Notes.', where: 'new', consent: true, role: 'maintainer', template: 'assistant' } as NewBotRequest
    await createBot(r, { seeyouraiHome: bh, harnessDir: harness, home, shortcut: null, ...newBotDeps })
    expect(envOf('scout').BOT_ROLE).toBeUndefined()
    expect(maintainerOf(bh)).toBeNull()
  })

  test('names: steward, then a free number', () => {
    expect(maintainerNameFor(() => false)).toEqual({ name: 'steward', clash: null })
    const taken = new Set(['steward', 'steward-2'])
    expect(maintainerNameFor(n => taken.has(n))).toEqual({ name: 'steward-3', clash: 'steward' })
  })
})

describe('pinned permissions', () => {
  test('the allow list is exactly this', () => {
    expect([...MAINTAINER_ALLOW]).toEqual([
      'mcp__web',
      ...MAINTAINER_READ_ALLOW,
      'Bash(seeyourai status)', 'Bash(seeyourai status:*)', 'Bash(seeyourai doctor)', 'Bash(seeyourai doctor --json)', 'Bash(seeyourai version)',
      'Bash(seeyourai daemon status)', 'Bash(seeyourai agent list)', 'Bash(seeyourai agent status:*)', 'Bash(seeyourai agent info:*)',
      'Bash(seeyourai agent brain-check:*)', 'Bash(seeyourai agent restart:*)', 'Bash(seeyourai agent sync:*)', 'Bash(seeyourai update --check)', 'Bash(seeyourai update)',
      'Bash(seeyourai worker status)', 'Bash(seeyourai worker start)', 'Bash(seeyourai worker stop)',
      'Bash(seeyourai internal steward status)', 'Bash(seeyourai internal steward settings)', 'Bash(seeyourai internal steward settings:*)', 'Bash(seeyourai internal steward propose:*)',
      'Bash(seeyourai internal steward do:*)', 'Bash(seeyourai internal steward history)', 'Bash(seeyourai internal steward history:*)',
      'Bash(seeyourai internal steward brain:*)', 'Bash(seeyourai learn history:*)', 'Bash(seeyourai learn:*)',
      'Bash(seeyourai internal exposure)', 'Bash(seeyourai internal exposure:*)',
      'Bash(df:*)', 'Bash(du -sh:*)', 'Bash(uname:*)', 'Bash(sw_vers)',
    ])
    expect([...MAINTAINER_READ_ALLOW]).toEqual([
      'Read', 'Glob', 'Grep',
      'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)', 'Bash(tail:*)', 'Bash(grep:*)', 'Bash(wc:*)',
    ])
    // nothing that removes, configures, signs in or turns it off
    for (const a of MAINTAINER_ALLOW) expect(a).not.toMatch(/\b(rm|sudo|config|remove|uninstall|auth|on|off)\b|update:\*|update --version|update --force/)
  })

  test('its settings allow its web channel, and a refresh adds it to an old file without touching the rest', async () => {
    agent()
    await ensure()
    const dir = envOf('steward').BOT_DIR!
    const file = join(dir, '.claude', 'settings.json')
    expect(JSON.parse(readFileSync(file, 'utf8')).permissions.allow).toContain('mcp__web')
    const old = JSON.parse(maintainerSettingsJson(bh, home))
    old.permissions.allow = old.permissions.allow.filter((a: string) => a !== 'mcp__web')
    old.permissions.allow.push('Bash(ls:*)')
    old.permissions.allow = old.permissions.allow.filter((a: string) => a !== 'mcp__web' && a !== 'Bash(seeyourai update)')
    old.permissions.deny = old.permissions.deny.filter((d: string) => d !== 'Bash(rm:*)')
    writeFileSync(file, JSON.stringify(old))
    expect(refreshMaintainerSettings(bh)).toContain('mcp__web')
    const now = JSON.parse(readFileSync(file, 'utf8')).permissions
    expect(now.allow).toContain('mcp__web')
    expect(now.allow).toContain('Bash(ls:*)')
    expect(now.allow).not.toContain('Bash(seeyourai update)')
    expect(now.deny).toEqual(old.permissions.deny)
    expect(refreshMaintainerSettings(bh)).toBeNull()
  })

  test('a refresh writes nothing through a .claude that leads out of its folder', async () => {
    agent()
    await ensure()
    const dir = envOf('steward').BOT_DIR!
    const theirs = join(bh, 'theirs')
    renameSync(join(dir, '.claude'), theirs)
    symlinkSync(theirs, join(dir, '.claude'))
    const old = JSON.parse(readFileSync(join(theirs, 'settings.json'), 'utf8'))
    old.permissions.allow = old.permissions.allow.filter((a: string) => a !== 'mcp__web')
    writeFileSync(join(theirs, 'settings.json'), JSON.stringify(old))
    expect(refreshMaintainerSettings(bh)).toContain(`${join(dir, '.claude')} is a link`)
    expect(readFileSync(join(theirs, 'settings.json'), 'utf8')).toBe(JSON.stringify(old))
  })

  test('a refresh adds the read-only allows and the find denies, and a removed rm stays out', async () => {
    agent()
    await ensure()
    const file = join(envOf('steward').BOT_DIR!, '.claude', 'settings.json')
    const old = JSON.parse(readFileSync(file, 'utf8'))
    const dropAllow = new Set<string>(MAINTAINER_READ_ALLOW)
    old.permissions.allow = old.permissions.allow.filter((a: string) => !dropAllow.has(a))
    const findDeny = new Set<string>(MAINTAINER_FIND_DENY)
    old.permissions.deny = old.permissions.deny.filter((d: string) => d !== 'Bash(rm:*)' && !findDeny.has(d))
    writeFileSync(file, JSON.stringify(old))
    const said = refreshMaintainerSettings(bh)
    expect(said).toContain('Read')
    expect(said).toContain('Bash(find * -delete*)')
    const now = JSON.parse(readFileSync(file, 'utf8')).permissions
    for (const a of MAINTAINER_READ_ALLOW) expect(now.allow).toContain(a)
    for (const d of MAINTAINER_FIND_DENY) expect(now.deny).toContain(d)
    expect(now.deny).not.toContain('Bash(rm:*)')
    expect(refreshMaintainerSettings(bh)).toBeNull()
  })

  test('the deny list: rm, sudo, system folders, seeyourai files, but not its own folder', () => {
    const deny = maintainerDeny(bh, home)
    for (const d of ['Bash(rm:*)', 'Bash(sudo:*)', 'Bash(find * -delete*)', 'Bash(find * -exec*)', 'Bash(find * -ok*)', 'Bash(seeyourai agent config:*)', 'Bash(seeyourai agent remove:*)', 'Bash(seeyourai uninstall:*)', 'Bash(seeyourai auth:*)',
      'Bash(seeyourai internal steward on:*)', 'Bash(seeyourai internal steward off:*)', 'Edit(//Applications/**)', 'Write(//System/**)', 'Edit(//Library/**)',
      'Edit(~/.seeyourai/config)', 'Write(~/.seeyourai/bots/**)', 'Edit(~/.seeyourai/auth/**)', 'Edit(~/.seeyourai/maintainer.json)', 'Write(~/.seeyourai/maintainer-proposals.json)', 'Edit(.claude/**)']) expect(deny).toContain(d)
    // the agent's own folder (under the brain) stays writable
    expect(deny.some(d => /\.seeyourai\/(\*\*|brain)/.test(d))).toBe(false)
    // a seeyourai home outside the user's home is named absolutely
    expect(maintainerDeny('/srv/demo-seeyourai', home)).toContain('Edit(//srv/demo-seeyourai/config)')
  })
})

describe('owner only', () => {
  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('people: it cannot be given to a person, and a record that names it is ignored', () => {
    const bots = readBotNames(bh)
    expect(resolvePersonAgents(['steward'], bots)).toMatchObject({ ok: false })
    expect(resolvePersonAgents(['helperbot'], bots)).toMatchObject({ ok: true })
    const m = bots.find(b => b.name === 'steward')!
    const h = bots.find(b => b.name === 'helperbot')!
    expect(personAgentsNow({ agents: [{ id: m.id!, name: m.name }, { id: h.id!, name: h.name }] }, bots)).toEqual(['helperbot'])
  })

  test('never the lead; no mail', async () => {
    await expect(setLeadBot(bh, join(bh, 'bots'), 'steward')).rejects.toThrow(/never the lead/)
    await expect(mailSetup(join(bh, 'bots'), 'steward', harness)).rejects.toThrow(/no mail/)
  })

  test('chat: members and other computers are refused; the owner is not', async () => {
    const { call } = routes()
    const member = { access: 'full', via: 'session', scope: 'member', signIn: true, person: { id: 'per_demo', name: 'Alex', agents: ['steward'] } } satisfies RouteCtx
    const host = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
    expect((await call(member, 'POST', '/api/chat/steward/threads/main/send', { text: 'hi' })).status).toBe(403)
    expect((await call(host, 'POST', '/api/chat/steward/threads/main/send', { text: 'hi' })).status).toBe(403)
    expect((await call(host, 'GET', '/api/chat/steward/threads/main')).status).toBe(403)
    expect((await call(ctxFull, 'POST', '/api/chat/steward/threads/main/send', { text: 'hi' })).status).toBe(200)
    // an ordinary agent is unchanged for another computer
    expect((await call(host, 'GET', '/api/chat/helperbot/threads/main')).status).toBe(200)
  })

  test('chat: a Chat-only device may read the Steward but not write to it', async () => {
    const { call } = routes()
    const noTerminal = { access: 'full', via: 'session', scope: 'no-terminal', profile: 'locked', signIn: true } satisfies RouteCtx
    expect((await call(ctxChat, 'POST', '/api/chat/steward/threads/main/send', { text: 'restart' })).status).toBe(403)
    expect((await call(ctxChat, 'POST', '/api/chat/steward/threads/main/answer', { card: 'x', choice: 0 })).status).toBe(403)
    expect((await call(ctxChat, 'DELETE', '/api/chat/steward/threads/main')).status).toBe(403)
    expect((await call(ctxChat, 'GET', '/api/chat/steward/threads/main')).status).toBe(200)
    expect((await call(noTerminal, 'POST', '/api/chat/steward/threads/main/send', { text: 'hi' })).status).toBe(200)
    // an ordinary agent is still open to a Chat-only device
    expect((await call(ctxChat, 'POST', '/api/chat/helperbot/threads/main/send', { text: 'hi' })).status).toBe(200)
  })

  test('the app talk API refuses it, whatever the token lists', async () => {
    const t = await createAppToken(authDir(bh), 'demo-app', ['steward', 'helperbot'])
    if (!t.ok) throw new Error(t.error)
    const api = createAppApi({ seeyouraiHome: bh, hasSession: async () => false, voice: {} as never, botState: async () => ({ awake: true, busy: false, running: true, waking: false, state: 'awake' }) as never, log: () => {} })
    const get = (bot: string) => api(new Request(`http://127.0.0.1:4302/api/app/v1/bots/${bot}/messages`, { headers: { authorization: `Bearer ${t.token}`, host: '127.0.0.1:4302' } }), { peerIp: '127.0.0.1' })
    expect((await get('steward')).status).toBe(403)
    expect((await get('helperbot')).status).toBe(200)
  })

  test('/api/bots flags it', async () => {
    const { call } = routes()
    const r = await call(ctxFull, 'GET', '/api/bots?local=1')
    expect(r.body.bots.find((b: any) => b.bot === 'steward')?.maintainer).toBe(true)
    expect(r.body.bots.find((b: any) => b.bot === 'helperbot')?.maintainer).toBeUndefined()
  })
})

// ---- propose, then tap ------------------------------------------------------------------

const ctxOwner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxFull = { access: 'full', via: 'session', scope: 'full', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxChat = { access: 'full', via: 'session', scope: 'chat', profile: 'locked', signIn: true } satisfies RouteCtx
/** A program on this computer, the Steward included, with sign-in on. */
const ctxLocal = { access: 'full', via: 'loopback', signIn: true } satisfies RouteCtx

/** Claude signed out, whatever this computer's own is. */
const signedOut = { machine: { which: () => null, exec: async () => ({ code: 1, stdout: '', stderr: '' }), newestTurn: () => null } } as const

function routes(lifecycle?: LifecycleDeps) {
  const route = webRoute({ seeyouraiHome: bh, port: 45124, hasSession: async () => false, deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) }, botAdmin: { ...signedOut, timeUp: () => new Promise(() => {}), ...(lifecycle ? { lifecycle } : {}) } })
  const call = async (ctx: RouteCtx, method: string, path: string, body?: object) => {
    const res = await route(new Request(`http://demo-host:45124${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), ctx)
    return { status: res?.status, body: (await res?.json()) as any }
  }
  return { call }
}

describe('propose, then tap (the default effort)', () => {
  beforeEach(async () => {
    agent()
    await ensure()
  })
  const ask = (call: ReturnType<typeof routes>['call'], set: object = { effort: 'high' }) =>
    call(ctxLocal, 'POST', '/api/maintainer/propose', { thread: 'main', set, why: 'Replies are too shallow.' })
  const tap = (call: ReturnType<typeof routes>['call'], ctx: RouteCtx, card: string, choice: number) =>
    call(ctx, 'POST', '/api/chat/steward/threads/main/answer', { card, choice })

  test('scopes', () => {
    expect(classifyRoute('POST', '/api/maintainer/propose')).toBe('full')
    expect(classifyRoute('GET', '/api/maintainer')).toBe('no-terminal')
  })

  test('a local program proposes; it cannot say yes; a Chat-only device cannot; a Full session can, once', async () => {
    const { call } = routes()
    const p = await ask(call)
    expect(p).toMatchObject({ status: 200, body: { ok: true, change: "Change this computer's default effort to high?" } })
    const card = (await readThread(bh, 'steward', 'main')).find(m => m.id === p.body.card)!
    expect(card).toMatchObject({ direction: 'out', decision: { question: "Change this computer's default effort to high?", choices: ['Yes, change it', 'No'] } })
    expect((await tap(call, ctxLocal, p.body.card, 0)).status).toBe(403)
    expect((await tap(call, ctxChat, p.body.card, 0)).status).toBe(403)
    expect(readDefaults(bh).effort).toBeNull()
    expect(await tap(call, ctxFull, p.body.card, 0)).toMatchObject({ status: 200, body: { ok: true, applied: true } })
    expect(readDefaults(bh).effort).toBe('high')
    expect(readProposals(bh)[0]).toMatchObject({ state: 'applied' })
    expect((await tap(call, ctxOwner, p.body.card, 0)).status).toBe(409)
  })

  test('turning checks off is never proposed; nor is a change that is already so', async () => {
    const { call } = routes()
    expect((await ask(call, { permissionMode: 'bypass' })).status).toBe(400)
    expect((await ask(call, { effort: 'turbo' })).status).toBe(400)
    expect((await ask(call, { permissionMode: 'auto' })).status).toBe(200)
    await writeDefaults(bh, { effort: 'high' })
    expect((await ask(call)).status).toBe(409)
    // members and other computers cannot propose
    expect((await call({ access: 'host', via: 'host', signIn: true } as RouteCtx, 'POST', '/api/maintainer/propose', { thread: 'main', set: { effort: 'low' } })).status).toBe(403)
  })

  test('No closes it, and changes nothing', async () => {
    const { call } = routes()
    const p = await ask(call)
    expect(await tap(call, ctxFull, p.body.card, 1)).toMatchObject({ status: 200, body: { applied: false } })
    expect(readDefaults(bh).effort).toBeNull()
    expect(readProposals(bh)[0]).toMatchObject({ state: 'declined' })
  })

  test('stale: the setting changed since it was proposed', async () => {
    const { call } = routes()
    const p = await ask(call)
    await writeDefaults(bh, { effort: 'medium' })
    expect((await tap(call, ctxFull, p.body.card, 0)).status).toBe(409)
    expect(readDefaults(bh).effort).toBe('medium')
  })

  test('a swapped record: the saved change no longer reads as the card does', async () => {
    const { call } = routes()
    const p = await ask(call)
    const file = join(bh, PROPOSALS_FILE)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.proposals[0].patch = { permissionMode: 'bypass' }
    writeFileSync(file, JSON.stringify(saved))
    expect((await tap(call, ctxFull, p.body.card, 0)).status).toBe(409)
    saved.proposals[0].patch = { effort: 'max' }
    writeFileSync(file, JSON.stringify(saved))
    expect((await tap(call, ctxFull, p.body.card, 0)).status).toBe(409)
    expect(readDefaults(bh)).toMatchObject({ effort: null, permissionMode: null })
  })

  test('a forged card that names a real proposal is refused', async () => {
    const { call } = routes()
    const p = await ask(call)
    const real = (await readThread(bh, 'steward', 'main')).find(m => m.id === p.body.card)!
    const thread = join(bh, 'channels', 'steward', 'web', 'threads', 'main.jsonl')
    writeFileSync(thread, readFileSync(thread, 'utf8') + JSON.stringify({ ...real, id: 'f0f0f0f0' }) + '\n')
    expect(await tap(call, ctxFull, 'f0f0f0f0', 0)).toMatchObject({ status: 409, body: { error: 'this card is not the proposal it names' } })
    // the real card, its text kept, but drawn as another question: refused
    const lines = readFileSync(thread, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
    const at = lines.findIndex(l => l.id === p.body.card)
    lines[at] = { ...lines[at], decision: { ...lines[at].decision, question: 'Keep everything as it is?' } }
    writeFileSync(thread, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
    expect(await tap(call, ctxFull, p.body.card, 0)).toMatchObject({ status: 409, body: { error: 'the card does not match the saved proposal' } })
    expect(readDefaults(bh).effort).toBeNull()
  })

  test('expired after a day', async () => {
    const { call } = routes()
    const p = await ask(call)
    const line = (await proposalCard(bh, 'steward', 'main', p.body.card))!
    let answered = false
    await expect(settleProposal(bh, 'steward', 'main', line, 0, async () => { answered = true }, Date.now() + PROPOSAL_TTL_MS + 60_000)).rejects.toThrow(/expired/)
    expect(answered).toBe(false)
    expect(readDefaults(bh).effort).toBeNull()
  })

  test('the change in words, and --set as the CLI reads it', () => {
    expect(changeText({ effort: 'high', remoteControl: false, model: null })).toBe("Change this computer's default model to not set, effort to high, Remote Control to off?")
    expect(parseSets(['effort=high', 'remote-control=off', 'startAtLogin=on', 'model=default'])).toEqual({ effort: 'high', remoteControl: false, startAtLogin: true, model: null })
    expect(() => parseSets(['colour=red'])).toThrow()
    expect(() => parseSets([])).toThrow()
  })

  test('propose straight from the module: the card carries the proposal', async () => {
    const { proposal, card } = await propose(bh, { bot: 'steward', thread: 'side', set: { dreaming: false }, why: '' })
    expect(card).toMatchObject({ id: proposal.card, maintainerProposal: proposal.id })
    expect((await proposalCard(bh, 'steward', 'side', proposal.card))?.maintainerProposal).toBe(proposal.id)
  })
})

// ---- hardening: auto permission mode, the role, remote control, other computers -------------

describe('the Steward keeps its own permission mode, and the owner can change it', () => {
  const hostCtx = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('made with --permission-mode auto and no remote control', () => {
    const env = envOf('steward')
    expect(env.BOT_CMD).toContain('--permission-mode auto')
    expect(env.BOT_CMD).not.toContain('--permission-mode default')
    expect(env.BOT_CMD).not.toContain('--remote-control')
    expect(env.BOT_REMOTE_CONTROL).toBe('off')
  })

  test('the computer defaults never reach it', () => {
    const d = { model: null, effort: null, permissionMode: 'bypass', remoteControl: true, startAtLogin: false, stopAccountSync: false, dreaming: false } as never
    const bare = { BOT_ROLE: 'maintainer' }
    expect(installDefaultsLaunchCmd('claude', bare, d)).toBe('claude')
    expect(installDefaultsLaunchCmd('claude', bare, { ...(d as object), permissionMode: 'auto' } as never)).toBe('claude')
    expect(inheritsPermissionMode(bare)).toBe(false)
    // an ordinary agent still follows them
    expect(installDefaultsLaunchCmd('claude', {}, d)).toContain('--dangerously-skip-permissions')
    expect(installDefaultsLaunchCmd('claude', {}, d)).toContain('--remote-control')
  })

  test('launch command gets --permission-mode auto; bypass and acceptEdits are repaired', () => {
    expect(maintainerLaunchCmd('claude --permission-mode default --no-chrome')).toBe('claude --permission-mode auto --no-chrome')
    expect(maintainerLaunchCmd('claude --permission-mode auto --no-chrome')).toBe('claude --permission-mode auto --no-chrome')
    expect(maintainerLaunchCmd('claude --permission-mode acceptEdits')).toBe('claude --permission-mode auto')
    expect(maintainerLaunchCmd('claude --permission-mode bypassPermissions')).toBe('claude --permission-mode auto')
    expect(maintainerLaunchCmd('claude --dangerously-skip-permissions')).toBe('claude --permission-mode auto')
    expect(maintainerCmdLoosens('claude --permission-mode auto')).toBe(false)
    expect(maintainerCmdLoosens('claude --permission-mode default')).toBe(false)
    expect(maintainerCmdLoosens('claude --permission-mode=auto')).toBe(false)
    expect(maintainerCmdLoosens('claude --permission-mode acceptEdits')).toBe(true)
    expect(maintainerCmdLoosens('claude --permission-mode bypassPermissions')).toBe(true)
    expect(maintainerCmdLoosens('claude --dangerously-skip-permissions')).toBe(true)
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode auto')).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode default')).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode acceptEdits')).not.toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode bypassPermissions')).not.toBeNull()
  })

  test('the owner sets its permission mode in Settings: auto, and bypass with a fresh proof; a local program and a plain Full session cannot loosen it', async () => {
    const { call } = routes()
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/permission-mode', { mode: 'auto' })).status).toBe(200)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode auto')
    // the Steward itself (a local program) and a session below Owner never loosen it
    expect((await call(ctxLocal, 'POST', '/api/bot/steward/permission-mode', { mode: 'bypass' })).status).toBeGreaterThanOrEqual(403)
    expect((await call(ctxFull, 'POST', '/api/bot/steward/permission-mode', { mode: 'bypass' })).status).toBe(403)
    // an owner session without a fresh proof is asked again
    expect((await call({ ...ctxOwner, proofAt: Date.now() - 3_600_000 }, 'POST', '/api/bot/steward/permission-mode', { mode: 'bypass' })).status).toBe(403)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode auto')
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/permission-mode', { mode: 'bypass' })).status).toBe(200)
    expect(envOf('steward').BOT_CMD).toContain('--dangerously-skip-permissions')
    expect(envOf('steward').PERMISSIONS).toBe('bypass')
    // the launch repair leaves the owner's choice alone, and puts it right when it was not the owner's
    expect(repairMaintainerLaunchFile(join(bh, 'bots', 'steward.env'))).toBeNull()
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/permission-mode', { mode: 'auto' })).status).toBe(200)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode auto')
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/permission-mode', { mode: 'auto' })).status).toBe(200)
  })

  test('the config route: the owner may switch its checks off; acceptEdits and a Full session still cannot; auto and default are accepted', async () => {
    const { call } = routes()
    const cmd = envOf('steward').BOT_CMD!
    for (const value of ['claude --permission-mode acceptEdits', 'claude --permission-mode bypassPermissions', 'claude --permission-mode=bypassPermissions']) {
      expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_CMD', value })).status).toBe(403)
    }
    expect((await call(ctxFull, 'POST', '/api/bot/steward/config', { key: 'BOT_CMD', value: 'claude --dangerously-skip-permissions' })).status).toBe(403)
    expect(envOf('steward').BOT_CMD).toBe(cmd)
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_CMD', value: cmd })).status).toBe(200)
    const asDefault = cmd.replace('--permission-mode auto', '--permission-mode default')
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_CMD', value: asDefault })).status).toBe(200)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode default')
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_CMD', value: 'claude --dangerously-skip-permissions' })).status).toBe(200)
    expect(envOf('steward').BOT_CMD).toBe('claude --dangerously-skip-permissions')
  })

  test('BOT_ROLE can be set, changed or removed by no config route, for any agent', async () => {
    const { call } = routes()
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/config', { key: 'BOT_ROLE', value: 'maintainer' })).status).toBe(403)
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_ROLE', value: 'other' })).status).toBe(403)
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'BOT_ROLE', unset: true })).status).toBe(403)
    expect(envOf('steward').BOT_ROLE).toBe('maintainer')
    expect(envOf('helperbot').BOT_ROLE).toBeUndefined()
    // the lower-level writers refuse too
    await expect(configSet(join(bh, 'bots'), 'helperbot', 'BOT_ROLE', 'maintainer')).rejects.toThrow(/role/)
    await expect(configUnset(join(bh, 'bots'), 'steward', 'BOT_ROLE')).rejects.toThrow(/role/)
    const cmd = envOf('steward').BOT_CMD!
    await configSet(join(bh, 'bots'), 'steward', 'BOT_CMD', cmd)
    await expect(configSet(join(bh, 'bots'), 'steward', 'BOT_CMD', 'claude --permission-mode bypassPermissions')).rejects.toThrow(/auto permission mode/)
    // the skip flag is the owner's alone: refused unless the caller says it is the owner's own change
    await expect(configSet(join(bh, 'bots'), 'steward', 'BOT_CMD', 'claude --dangerously-skip-permissions')).rejects.toThrow(/owner's alone/)
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --dangerously-skip-permissions', true)).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --dangerously-skip-permissions --permission-mode auto', true)).not.toBeNull()
    await expect(configSet(join(bh, 'bots'), 'steward', 'BOT_CMD', 'claude --permission-mode acceptEdits')).rejects.toThrow(/auto permission mode/)
    expect(envOf('steward').BOT_CMD).toBe(cmd)
  })

  test('the deny list keeps it out of Claude Code settings', () => {
    const deny = maintainerDeny(bh, home)
    expect(deny).toContain('Edit(~/.claude/**)')
    expect(deny).toContain('Write(~/.claude/**)')
    expect(deny).toContain('Edit(.claude/**)')
  })

  test("another computer cannot read its activity or board", async () => {
    const { call } = routes()
    for (const path of ['/api/bot/steward/activity', '/api/bot/steward/board', '/api/bot/steward/board/feed']) {
      expect((await call(hostCtx, 'GET', path)).status).toBe(403)
      expect((await call(ctxFull, 'GET', path)).status).toBe(200)
    }
    expect((await call(hostCtx, 'GET', '/api/bot/helperbot/board')).status).toBe(200)
  })
})

describe('the Steward cannot be moved off its pinned launch', () => {
  const hostCtx = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
  beforeEach(async () => {
    agent()
    await ensure()
  })
  const bots = () => join(bh, 'bots')

  test('a harness switch is refused by the route and by the function; the file is unchanged', async () => {
    const before = readFileSync(join(bots(), 'steward.env'), 'utf8')
    const { call } = routes()
    for (const harness of ['codex', 'antigravity', 'grok', 'claude-code', 'ollama']) {
      expect((await call(ctxOwner, 'POST', '/api/bot/steward/harness', { harness })).status).toBe(403)
    }
    const { switchHarness } = await import('../src/agent-settings/runs-on.ts')
    const p = { envPath: join(bots(), 'steward.env'), bot: 'steward', seeyouraiHome: bh, harnessDir: harness }
    await expect(switchHarness(p, { harness: 'codex' }, { which: () => '/usr/bin/codex' } as any)).rejects.toThrow(/cannot be changed/)
    const { saveProvider } = await import('../src/agent-settings/provider.ts')
    expect(() => saveProvider(p, { provider: 'ollama', model: 'm', rev: 'x' } as any)).toThrow(/cannot be changed/)
    expect(readFileSync(join(bots(), 'steward.env'), 'utf8')).toBe(before)
    expect((await call(ctxOwner, 'GET', '/api/bot/helperbot/harness')).status).toBe(200)
  })

  test('BOT_HARNESS and BOT_PROVIDER writes are refused, set or unset', async () => {
    for (const key of ['BOT_HARNESS', 'BOT_PROVIDER']) {
      await expect(configSet(bots(), 'steward', key, 'codex')).rejects.toThrow(/cannot be changed/)
      await expect(configUnset(bots(), 'steward', key)).rejects.toThrow(/cannot be changed/)
    }
    await configSet(bots(), 'helperbot', 'BOT_HARNESS', 'codex') // another agent is untouched
  })

  test('BOT_CMD must be the pinned launch: no --settings, --allowedTools, unset, or a changed mode', async () => {
    const cmd = envOf('steward').BOT_CMD!
    for (const value of [`${cmd} --settings /x.json`, `${cmd} --allowedTools Bash`, `${cmd} --allowed-tools=Bash`, 'claude', 'claude --permission-mode acceptEdits', 'claude --permission-mode plan']) {
      await expect(configSet(bots(), 'steward', 'BOT_CMD', value)).rejects.toThrow()
    }
    await expect(configUnset(bots(), 'steward', 'BOT_CMD')).rejects.toThrow(/cannot be removed/)
    expect(envOf('steward').BOT_CMD).toBe(cmd)
    await configSet(bots(), 'steward', 'BOT_CMD', cmd) // the pinned value itself is fine
  })

  test('resetting permission mode to the computer default is refused for it', async () => {
    const { call } = routes()
    const cmd = envOf('steward').BOT_CMD
    const r = await call(ctxOwner, 'POST', '/api/bot/steward/use-default', { field: 'permissionMode' })
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).toMatch(/permission/)
    expect(envOf('steward').BOT_CMD).toBe(cmd)
  })

  test('another computer cannot read its calendar, runs or activity, nor see it in the fleet or board lists', async () => {
    const { call } = routes()
    for (const path of ['/api/activity?bot=steward', '/api/calendar?bot=steward', '/api/schedules/runs?bot=steward']) {
      expect((await call(hostCtx, 'GET', path)).status).toBe(403)
    }
    expect((await call(hostCtx, 'GET', '/api/activity?bot=helperbot')).status).toBe(200)
    const fleet = await call(hostCtx, 'GET', '/api/fleet?local=1')
    expect(fleet.body.bots.map((b: any) => b.bot)).toEqual(['helperbot'])
    const own = await call(ctxFull, 'GET', '/api/fleet?local=1')
    expect(own.body.bots.map((b: any) => b.bot)).toContain('steward')
    const work = await call(hostCtx, 'GET', '/api/board/work?local=1')
    expect(work.body.bots.map((b: any) => b.bot)).toEqual(['helperbot'])
  })

  test('another computer does not get its links or its avatar still; the owner does not lose them', async () => {
    const { call } = routes()
    const links = await call(hostCtx, 'GET', '/api/links?local=1')
    expect(links.status).toBe(200)
    expect(links.body.bots.map((b: any) => b.bot ?? b.name)).not.toContain('steward')
    expect((await call(hostCtx, 'GET', '/api/links?bot=steward')).status).toBe(403)
    const own = await call(ctxFull, 'GET', '/api/links?local=1')
    expect(own.body.bots.map((b: any) => b.bot ?? b.name)).toContain('steward')
    expect((await call(hostCtx, 'GET', '/api/bot/steward/avatar-still')).status).toBe(403)
    expect((await call(hostCtx, 'GET', '/api/bot/helperbot/avatar-still')).status).not.toBe(403)
  })

  test('no Telegram for it: enable, built-in, allow and policy are refused; helperbot is not', async () => {
    const { call } = routes()
    for (const body of [{ action: 'enable' }, { action: 'builtin' }, { action: 'allow', id: '123456789' }, { action: 'policy', policy: 'allowlist' }]) {
      const r = await call(ctxOwner, 'POST', '/api/bot/steward/telegram', body)
      expect(r.status).toBe(403)
    }
    expect(envOf('steward').BOT_CMD).not.toContain('telegram')
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/telegram', { action: 'enable' })).status).not.toBe(403)
  })

  test('the CLI prints one plain line and exits non-zero', () => {
    const run = (...a: string[]) => Bun.spawnSync(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'agent', 'config', 'steward', ...a], { env: { ...process.env, SEEYOURAI_HOME: bh }, stderr: 'pipe', stdout: 'pipe' })
    for (const a of [['set', 'BOT_HARNESS=codex'], ['unset', 'BOT_CMD'], ['set', 'BOT_CMD=claude --permission-mode bypassPermissions'], ['set', 'BOT_CMD=claude --permission-mode acceptEdits']]) {
      const r = run(...a)
      expect(r.exitCode).not.toBe(0)
      const err = r.stderr.toString()
      expect(err).toMatch(/Steward|launch command|default permission/)
      expect(err).not.toMatch(/\n\s+at /)
    }
  })
})

describe('model and effort changes keep the pin', () => {
  beforeEach(async () => { agent(); await ensure() })
  test('--model and --effort set through config are accepted and the pin stays', async () => {
    const bots = join(bh, 'bots')
    const pinned = envOf('steward').BOT_CMD!
    await configSet(bots, 'steward', 'BOT_CMD', withFlagValue(pinned, '--model', 'opus'))
    await configSet(bots, 'steward', 'BOT_CMD', withFlagValue(envOf('steward').BOT_CMD!, '--effort', 'high'))
    const cmd = envOf('steward').BOT_CMD!
    expect(cmd).toContain('--model opus')
    expect(cmd).toContain('--effort high')
    expect(cmd).toContain('--permission-mode auto')
    expect(cmd).toContain('server:web')
  })
  test('the fleet change applies model and effort to it', async () => {
    const bots = join(bh, 'bots')
    const f = { seeyouraiHome: bh, botsDir: bots, restart: async () => 'restarted' } as any
    const r = { id: 'r-1', action: 'set-model', value: 'opus', bots: ['steward'], status: 'pending', createdAt: new Date().toISOString() } as any
    const done = await applyChange(r, 'owner', f)
    expect(done.results?.[0]?.skipped).toBeFalsy()
    const r2 = await applyChange({ ...r, id: 'r-2', action: 'set-effort', value: 'high' }, 'owner', f)
    expect(r2.results?.[0]?.skipped).toBeFalsy()
    const cmd = envOf('steward').BOT_CMD!
    expect(cmd).toMatch(/--model opus/); expect(cmd).toMatch(/--effort high/); expect(cmd).toContain('--permission-mode auto')
  })
  test('anything that loosens or adds a channel is still refused', () => {
    const cmd = envOf('steward').BOT_CMD!
    for (const extra of ['--remote-control', '--add-dir /x', '--permission-prompt-tool t', '--settings s', '--allowedTools Bash', '--channels plugin:telegram@x', '--dangerously-load-development-channels server:web server:telegram', '; rm x', '$(x)']) {
      expect(maintainerWriteRefusal('BOT_CMD', `${cmd} ${extra}`)).not.toBeNull()
    }
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --model opus --permission-mode auto')).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --model opus --permission-mode default')).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode acceptEdits')).not.toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode bypassPermissions')).not.toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --model opus')).not.toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'codex --permission-mode auto')).not.toBeNull()
  })
})

describe('an existing Steward is moved to auto on repair', () => {
  beforeEach(async () => { agent(); await ensure() })
  const envPath = () => join(bh, 'bots', 'steward.env')
  const put = (cmd: string) => {
    const text = readFileSync(envPath(), 'utf8')
    const current = envOf('steward').BOT_CMD!
    writeFileSync(envPath(), text.replace(current, cmd))
  }

  test('default, bypass and acceptEdits become auto; a command the check refuses is left', () => {
    const made = envOf('steward').BOT_CMD!
    expect(made).toContain('--permission-mode auto')
    const older = made.replace('--permission-mode auto', '--permission-mode default --model opus')
    put(older)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode default')
    expect(repairMaintainerLaunch(bh)).toMatch(/--permission-mode auto/)
    const cmd = envOf('steward').BOT_CMD!
    expect(cmd).toContain('--permission-mode auto')
    expect(cmd).not.toContain('default')
    expect(cmd).toContain('--model opus')
    expect(cmd).toContain('server:web')
    expect(repairMaintainerLaunch(bh)).toBeNull()
    for (const mode of ['acceptEdits', 'bypassPermissions']) {
      put(cmd.replace('--permission-mode auto', `--permission-mode ${mode}`))
      expect(repairMaintainerLaunch(bh)).toMatch(/auto/)
      expect(envOf('steward').BOT_CMD).toContain('--permission-mode auto')
      expect(envOf('steward').BOT_CMD).not.toContain(mode)
    }
    put(cmd.replace('--permission-mode auto', '--permission-mode default --settings /x.json'))
    expect(repairMaintainerLaunch(bh)).toBeNull()
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode default')
    expect(envOf('steward').BOT_CMD).toContain('--settings')
    expect(repairMaintainerLaunchFile(join(bh, 'bots', 'helperbot.env'))).toBeNull()
  })

  test('a model without auto mode gets default, and the repair follows a model change both ways', () => {
    expect(maintainerLaunchCmd('claude --model haiku')).toBe('claude --permission-mode default --model haiku')
    expect(maintainerLaunchCmd('claude --model opus --dangerously-skip-permissions')).toBe('claude --permission-mode auto --model opus')
    const cmd = envOf('steward').BOT_CMD!
    put(`${cmd} --model haiku`)
    expect(repairMaintainerLaunch(bh)).toMatch(/default/)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode default')
    expect(envOf('steward').BOT_CMD).toContain('--model haiku')
    expect(repairMaintainerLaunch(bh)).toBeNull()
    put(envOf('steward').BOT_CMD!.replace('--model haiku', '--model opus'))
    expect(repairMaintainerLaunch(bh)).toMatch(/auto/)
    expect(envOf('steward').BOT_CMD).toContain('--permission-mode auto')
    expect(envOf('helperbot').BOT_CMD).toBe('claude')
  })
})

describe('the launch command is parsed, not searched', () => {
  const pin = 'claude --permission-mode auto --no-chrome --dangerously-load-development-channels server:web'
  test('the pinned launch command passes, with model and effort', () => {
    for (const base of ['claude', 'claude --permission-mode auto --no-chrome --remote-control', 'claude --dangerously-skip-permissions']) {
      expect(maintainerWriteRefusal('BOT_CMD', maintainerLaunchCmd(base))).toBeNull()
    }
    expect(maintainerWriteRefusal('BOT_CMD', pin)).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', pin.replace('--permission-mode auto', '--permission-mode default'))).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', `${pin} --model opus --effort high`)).toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode acceptEdits --no-chrome')).not.toBeNull()
    expect(maintainerWriteRefusal('BOT_CMD', 'claude --permission-mode bypassPermissions --no-chrome')).not.toBeNull()
  })
  test('every bypass is refused', () => {
    const bad = [
      'sh /tmp/x.sh claude --permission-mode default',
      'PATH=/tmp/evil claude --permission-mode default',
      '/tmp/evil/claude --permission-mode default',
      `${pin} '--set''tings' x`,
      `${pin} '--chan''nels' plugin:telegram@x`,
      `${pin} --settings s`,
      `${pin} --channels plugin:telegram@claude-plugins-official`,
      `${pin} --mcp-config x`,
      `${pin} --append-system-prompt x`,
      `${pin} --model=opus`,
      `${pin} --model --dangerously-skip-permissions`,
      `${pin} --model -p`,
      `${pin} --model\topus`,
      `claude\t--permission-mode default`,
      `${pin} --model opus --model sonnet`,
      `${pin} --effort extreme`,
      `${pin} --model opus[1m]`,
      `${pin} extra`,
      'claude --permission-mode=default',
      'claude --permission-mode default --permission-mode auto',
      'claude --permission-mode default\n--settings s',
      'env FOO=1 claude --permission-mode default',
      'claude --model opus',
    ]
    for (const v of bad) expect(maintainerWriteRefusal('BOT_CMD', v)).not.toBeNull()
  })
})

describe('the canvas tap follows the Steward door', () => {
  beforeEach(async () => { agent(); await ensure() })
  const ctxMember = { access: 'full', via: 'session', scope: 'member', profile: 'locked', signIn: true } satisfies RouteCtx
  const ctxHost = { access: 'full', via: 'host', scope: 'owner', profile: 'locked', signIn: true } satisfies RouteCtx
  test('Chat-only, member and host are refused; other agents are not', async () => {
    const { call } = routes()
    const path = (b: string) => `/api/bot/${b}/canvas/action`
    for (const ctx of [ctxChat, ctxMember, ctxHost]) expect((await call(ctx, 'POST', path('steward'), {})).status).toBe(403)
    expect((await call(ctxChat, 'POST', path('helperbot'), {})).status).not.toBe(403)
    expect((await call(ctxOwner, 'POST', path('steward'), {})).status).not.toBe(403)
  })
})

// ---- cleanup and agent config: propose, do, undo, trash, history -------------------------------

describe('the Steward cleans up and sets agent config: tap or do', () => {
  const tap = (call: ReturnType<typeof routes>['call'], ctx: RouteCtx, card: string, choice: number) =>
    call(ctx, 'POST', '/api/chat/steward/threads/main/answer', { card, choice })
  const ask = (call: ReturnType<typeof routes>['call'], body: object) =>
    call(ctxLocal, 'POST', '/api/maintainer/propose', { thread: 'main', why: 'Old and unused.', ...body })
  const junk = (name: string, bytes = 100): string => {
    const d = join(root, 'junk', name)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'a.log'), 'x'.repeat(bytes))
    return d
  }
  const env = (over: object = {}) => ({ restartAgent: async () => ({ ok: true }), ...over })
  const input = (over: object) => ({ bot: 'steward', thread: 'main', why: 'tidy', ...over })
  const trashIds = () => trashDirs().flatMap(d => readdirSync(join(bh, 'trash', d)))
  const trashDirs = () => (existsSync(join(bh, 'trash')) ? readdirSync(join(bh, 'trash')) : [])

  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('the paths it refuses, for propose and do alike', async () => {
    const { call } = routes()
    const ok = junk('ok')
    const brain = join(home, 'agents', 'helperbot')
    mkdirSync(join(brain, 'cache'), { recursive: true })
    mkdirSync(join(root, 'junk', 'memory'), { recursive: true })
    mkdirSync(join(root, 'junk', '.claude'), { recursive: true })
    mkdirSync(join(root, 'junk', 'repo', '.git'), { recursive: true })
    for (const d of ['auth', 'bots', 'channels', 'mail']) mkdirSync(join(bh, d, 'x'), { recursive: true })
    writeFileSync(join(bh, 'config'), 'A=1\n')
    symlinkSync(ok, join(root, 'junk', 'link'))
    const bad: [string, string][] = [
      ['junk/ok', 'absolute'], [join(root, 'junk', '*'), 'globs'], [root + '/junk/x/../ok', '".."'],
      [join(root, 'junk', 'link'), 'symbolic link'], [join(root, 'junk', 'nope'), 'does not exist'],
      ['/Applications', 'system'], [home, "agent's own folder"], [bh, 'whole folder'], [join(brain, 'cache'), "agent's own folder"],
      [join(root, 'junk', 'memory'), 'brain'], [join(root, 'junk', '.claude'), 'brain'], [join(root, 'junk', 'repo', '.git'), '.git'],
      [join(bh, 'auth', 'x'), 'auth'], [join(bh, 'bots', 'x'), 'bots'], [join(bh, 'channels', 'x'), 'channels'], [join(bh, 'mail', 'x'), 'mail'],
      [join(bh, 'config'), "install's own files"], ['/usr/bin', 'not in the seeyourai folder'],
    ]
    for (const [path, why] of bad) {
      const p = await ask(call, { kind: 'delete', paths: [path] })
      expect([path, (p.status ?? 0) < 400]).toEqual([path, false])
      expect(String(p.body.error)).toContain(why)
      const d = await call(ctxLocal, 'POST', '/api/maintainer/do', { thread: 'main', kind: 'delete', paths: [path] })
      expect(d.status).toBeGreaterThanOrEqual(400)
    }
    expect((await ask(call, { kind: 'delete', paths: Array.from({ length: 51 }, (_, i) => join(root, `f${i}`)) })).body.error).toContain('at most 50')
    expect(existsSync(ok)).toBe(true)
    expect(readProposals(bh)).toHaveLength(0)
    // the user's home folder itself, and ~/Library, whatever the temp folder is
    mkdirSync(join(root, 'uh', 'Library', 'Caches'), { recursive: true })
    for (const p of [join(root, 'uh'), join(root, 'uh', 'Library', 'Caches')]) {
      await expect(propose(bh, input({ kind: 'delete', paths: [p], env: { userHome: join(root, 'uh') } }))).rejects.toThrow(/home folder|system or application/)
    }
    // a known worktree folder may hold a .git of its own
    const wt = join(root, 'wts', 'repo__branch')
    mkdirSync(join(wt, '.git'), { recursive: true })
    const r = await doNow(bh, input({ kind: 'delete', paths: [join(wt, '.git')], env: env({ worktreeRoots: [join(root, 'wts')] }) }))
    expect(r.done).toBe(true)
  })

  test('propose delete: the card lists paths and size; a local program and a Chat device cannot say yes; the owner can; it goes to the trash', async () => {
    const { call } = routes()
    const dir = junk('old-cache', 3000)
    const p = await ask(call, { kind: 'delete', paths: [dir] })
    expect(p.status).toBe(200)
    expect(p.body.change).toContain(dir)
    expect(p.body.change).toContain('3 KB')
    expect((await tap(call, ctxLocal, p.body.card, 0)).status).toBe(403)
    expect((await tap(call, ctxChat, p.body.card, 0)).status).toBe(403)
    expect(existsSync(dir)).toBe(true)
    expect(await tap(call, ctxFull, p.body.card, 0)).toMatchObject({ status: 200, body: { applied: true } })
    expect(existsSync(dir)).toBe(false)
    const [day] = trashDirs()
    const [id] = readdirSync(join(bh, 'trash', day!))
    const moved = readdirSync(join(bh, 'trash', day!, id!))
    expect(moved).toContain('manifest.json')
    expect(existsSync(join(bh, 'trash', day!, id!, '0-old-cache', 'a.log'))).toBe(true)
    // said in the thread, and written to the history
    expect((await readThread(bh, 'steward', 'main')).some(m => m.direction === 'out' && /Moved 1 item to the trash/.test(m.text))).toBe(true)
    expect(readDecisions(bh)).toMatchObject([{ kind: 'delete', event: 'applied', how: 'tap', paths: [dir] }])
    expect((await tap(call, ctxOwner, p.body.card, 0)).status).toBe(409)
  })

  test('No does nothing; an old proposal has expired', async () => {
    const { call } = routes()
    const a = junk('a')
    const p = await ask(call, { kind: 'delete', paths: [a] })
    expect(await tap(call, ctxFull, p.body.card, 1)).toMatchObject({ status: 200, body: { applied: false } })
    expect(existsSync(a)).toBe(true)
    expect(readDecisions(bh)).toMatchObject([{ event: 'declined', paths: [a] }])
    const q = await propose(bh, input({ kind: 'delete', paths: [a] }))
    const line = (await proposalCard(bh, 'steward', 'main', q.card.id))!
    await expect(settleProposal(bh, 'steward', 'main', line, 0, async () => {}, Date.now() + PROPOSAL_TTL_MS + 60_000)).rejects.toThrow(/expired/)
    expect(existsSync(a)).toBe(true)
  })

  test('stale: a path that grew by more than 10%, changed kind, or now resolves elsewhere is refused at the tap', async () => {
    const { call } = routes()
    const grown = junk('grown', 1000)
    const swapped = junk('swapped')
    const kind = junk('kind')
    const gp = await ask(call, { kind: 'delete', paths: [grown] })
    const sp = await ask(call, { kind: 'delete', paths: [swapped] })
    const kp = await ask(call, { kind: 'delete', paths: [kind] })
    writeFileSync(join(grown, 'b.log'), 'x'.repeat(2000))
    expect(await tap(call, ctxFull, gp.body.card, 0)).toMatchObject({ status: 409 })
    // a path whose realpath changed between propose and apply: the folder is replaced by a link elsewhere
    rmSync(swapped, { recursive: true })
    const elsewhere = junk('elsewhere')
    symlinkSync(elsewhere, swapped)
    expect(await tap(call, ctxFull, sp.body.card, 0)).toMatchObject({ status: 409 })
    expect(existsSync(join(elsewhere, 'a.log'))).toBe(true)
    // a folder that became a file
    rmSync(kind, { recursive: true })
    writeFileSync(kind, 'x'.repeat(100))
    expect(await tap(call, ctxFull, kp.body.card, 0)).toMatchObject({ status: 409 })
    expect(existsSync(grown)).toBe(true)
    expect(trashDirs()).toEqual([])
  })

  test('a swapped record cannot name other paths than its card', async () => {
    const { call } = routes()
    const a = junk('a')
    const b = junk('b')
    const p = await ask(call, { kind: 'delete', paths: [a] })
    const file = join(bh, PROPOSALS_FILE)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.proposals[0].action.items[0].path = b
    saved.proposals[0].action.items[0].real = realpathSync(b)
    writeFileSync(file, JSON.stringify(saved))
    expect((await tap(call, ctxFull, p.body.card, 0)).status).toBe(409)
    expect(existsSync(b)).toBe(true)
  })

  test('do delete: applied at once, a receipt with Undo, Undo restores, Fine keeps; history says so', async () => {
    const a = junk('a', 500)
    const r = await doNow(bh, input({ kind: 'delete', paths: [a] }))
    expect(r).toMatchObject({ done: true })
    expect(existsSync(a)).toBe(false)
    expect(r.card.decision).toMatchObject({ choices: ['Undo', 'Fine'] })
    expect(r.card.text).toContain('Moved 1 item to the trash')
    const line = (await proposalCard(bh, 'steward', 'main', r.card.id))!
    // a non-owner may not undo (the route's gate), and the owner's tap restores it
    const { call } = routes()
    expect((await tap(call, ctxLocal, r.card.id, 0)).status).toBe(403)
    expect(await tap(call, ctxOwner, r.card.id, 0)).toMatchObject({ status: 200, body: { undone: true } })
    expect(readFileSync(join(a, 'a.log'), 'utf8')).toBe('x'.repeat(500))
    expect(readProposals(bh).find(p => p.id === r.proposal.id)).toMatchObject({ state: 'undone', reviewed: 'undone' })
    expect(readDecisions(bh).map(d => d.event)).toEqual(['applied', 'undone'])
    expect(line.maintainerProposal).toBe(r.proposal.id)
    // a second tap on the same receipt is refused; Fine on another keeps it
    expect((await tap(call, ctxOwner, r.card.id, 0)).status).toBe(409)
    const b = join(root, 'other', 'b')
    mkdirSync(b, { recursive: true })
    const r2 = await doNow(bh, input({ kind: 'delete', paths: [b] }))
    expect(await tap(call, ctxOwner, r2.card.id, 1)).toMatchObject({ status: 200 })
    expect(existsSync(b)).toBe(false)
    expect(readDecisions(bh).at(-1)).toMatchObject({ event: 'kept', how: 'tap' })
  })

  test('undo: an item whose place is taken stays in the trash, held from the sweep, and a later Undo retries it; the sweep empties after 7 days only', async () => {
    const a = junk('a')
    const b = junk('b')
    const r = await doNow(bh, input({ kind: 'delete', paths: [a, b] }))
    expect(r.card.text).toContain('kept 7 days')
    expect(r.card.text).toContain('when emptied')
    expect(r.card.text).not.toMatch(/freeing/)
    mkdirSync(a)
    const { call } = routes()
    // b goes back, a does not: said in the thread, the receipt stays open, a is still in the trash
    expect(await tap(call, ctxOwner, r.card.id, 0)).toMatchObject({ status: 200 })
    expect(existsSync(join(b, 'a.log'))).toBe(true)
    expect((await readThread(bh, 'steward', 'main')).some(m => /Put back 1 of 2.*exists again/.test(m.text))).toBe(true)
    const [day] = trashDirs()
    const [id] = readdirSync(join(bh, 'trash', day!))
    const manifest = JSON.parse(readFileSync(join(bh, 'trash', day!, id!, 'manifest.json'), 'utf8'))
    expect(manifest.held).toBe(true)
    expect(manifest.items.map((i: { real: string }) => i.real)).toEqual([realpathSync(a)])
    expect(await sweepTrash(bh, Date.now() + 30 * 86_400_000)).toBe(0)
    expect(trashIds()).toHaveLength(1)
    // a later Undo retries just that one
    rmSync(a, { recursive: true })
    expect(await tap(call, ctxOwner, r.card.id, 0)).toMatchObject({ status: 200, body: { undone: true } })
    expect(existsSync(join(a, 'a.log'))).toBe(true)
    expect(trashIds()).toEqual([])
    // nothing could go back: refused, and the receipt stays
    const c = join(root, 'far1', 'c')
    mkdirSync(c, { recursive: true })
    const r2 = await doNow(bh, input({ kind: 'delete', paths: [c] }))
    mkdirSync(c)
    const line = (await proposalCard(bh, 'steward', 'main', r2.card.id))!
    await expect(settleProposal(bh, 'steward', 'main', line, 0, async () => {})).rejects.toThrow(/exists again/)
    rmSync(c, { recursive: true })
    // an untouched entry: the sweep keeps it for 7 days, then empties it
    const d = join(root, 'far2', 'd')
    mkdirSync(d, { recursive: true })
    expect(await doNow(bh, input({ kind: 'delete', paths: [d] }))).toMatchObject({ done: true })
    expect(await sweepTrash(bh, Date.now() + 8 * 86_400_000)).toBe(1) // d (c is held)
    expect(trashIds()).toHaveLength(1)
    await expect(settleProposal(bh, 'steward', 'main', line, 0, async () => {})).resolves.toMatchObject({ undone: true })
  })

  test('the trash sweep never follows a link planted in the trash, and never removes a folder it did not write', async () => {
    const victim = join(bh, 'keepme')
    mkdirSync(join(victim, 'inner'), { recursive: true })
    writeFileSync(join(victim, 'inner', 'secret.txt'), 'demo')
    mkdirSync(join(bh, 'trash'), { recursive: true })
    symlinkSync(victim, join(bh, 'trash', '2020-01-01'))
    mkdirSync(join(bh, 'trash', '2020-01-02', 'foreign'), { recursive: true })
    writeFileSync(join(bh, 'trash', '2020-01-02', 'foreign', 'x.txt'), 'demo')
    expect(await sweepTrash(bh, Date.now() + 30 * 86_400_000)).toBe(0)
    expect(existsSync(join(victim, 'inner', 'secret.txt'))).toBe(true)
    expect(existsSync(join(bh, 'trash', '2020-01-02', 'foreign', 'x.txt'))).toBe(true)
  })

  test('do falls back to the Yes/No card: --ask, too many items, and something the owner undid or declined before', async () => {
    const a = junk('a')
    const asked = await doNow(bh, input({ kind: 'delete', paths: [a], ask: true }))
    expect(asked).toMatchObject({ done: false, asked: 'marked to ask first' })
    expect(asked.card.decision).toMatchObject({ choices: ['Yes, change it', 'No'] })
    expect(existsSync(a)).toBe(true)
    const many = Array.from({ length: 21 }, (_, i) => junk(`m${i}`))
    expect(await doNow(bh, input({ kind: 'delete', paths: many }))).toMatchObject({ done: false })
    expect(many.every(p => existsSync(p))).toBe(true)
  })

  test('history: undone and declined things make a similar do ask instead; the CLI words', async () => {
    const x = junk('x1')
    const first = await doNow(bh, input({ kind: 'delete', paths: [x] }))
    expect(first.done).toBe(true)
    const line = (await proposalCard(bh, 'steward', 'main', first.card.id))!
    await settleProposal(bh, 'steward', 'main', line, 0, async () => {})
    const y = junk('x2')
    const again = await doNow(bh, input({ kind: 'delete', paths: [y] }))
    expect(again).toMatchObject({ done: false })
    expect(again.asked).toMatch(/you undid a similar cleanup/)
    expect(readDecisions(bh, 'delete').map(d => d.event)).toEqual(['applied', 'undone'])
    expect(readDecisions(bh, 'settings')).toEqual([])
    expect(parseAction(['delete', '/tmp/a', '/tmp/b', '--why', 'old', '--ask'], 'do')).toEqual({ kind: 'delete', thread: 'main', why: 'old', ask: true, paths: ['/tmp/a', '/tmp/b'] })
    expect(parseAction(['agent-config', 'helperbot', 'IDLE_COMPACT_TOKENS=150000', '--unset', 'BOT_EMOJI', '--restart', '--thread', 't'], 'propose')).toMatchObject({ kind: 'agent-config', agent: 'helperbot', set: { IDLE_COMPACT_TOKENS: '150000' }, unset: ['BOT_EMOJI'], restart: true, thread: 't' })
    expect(parseAction(['--set', 'effort=high'], 'propose')).toMatchObject({ kind: 'settings', set: { effort: 'high' } })
    expect(() => parseAction(['delete', '/tmp/a', '--ask'], 'propose')).toThrow()
    expect(() => parseAction(['delete'], 'do')).toThrow()
  })

  test('agent-config: what it never sets', async () => {
    const { call } = routes()
    const set = (agent: string, s: Record<string, string>, extra: object = {}) => ask(call, { kind: 'agent-config', agent, set: s, ...extra })
    for (const bad of <Record<string, string>[]>[{ TELEGRAM_BOT_TOKEN: 'x' }, { ANTHROPIC_API_KEY: 'x' }, { BOT_SECRET: 'x' }, { DB_PASSWORD: 'x' }, { TELEGRAM_CHAT_ID: '1' }, { BOT_ROLE: 'maintainer' }, { BOT_DIR: '/tmp' }, { NOT_A_SETTING: '1' },
      { BOT_CMD: 'claude --dangerously-skip-permissions' }, { BOT_CMD: 'claude --permission-mode bypassPermissions' }, { BOT_CMD: 'claude --permission-mode acceptEdits' }]) {
      expect([JSON.stringify(bad), (await set('helperbot', bad)).status]).toEqual([JSON.stringify(bad), 403])
    }
    expect((await set('helperbot', { IDLE_COMPACT_TOKENS: '9' }, { unset: ['BOT_ANTHROPIC_KEY'] })).status).toBe(403)
    expect((await set('steward', { BOT_EMOJI: 'x' })).status).toBe(403)
    expect((await set('nobody', { BOT_EMOJI: 'x' })).status).toBe(404)
    expect((await set('helperbot', { CONTEXT_WINDOW_TOKENS: 'banana' })).status).toBe(400)
    expect(envOf('helperbot').BOT_CMD).toBe('claude')
    expect(readProposals(bh)).toHaveLength(0)
    // a launch command is never the Steward's to change, even a harmless-looking one
    expect((await set('helperbot', { BOT_CMD: 'claude --permission-mode auto' })).status).toBe(403)
    expect((await set('helperbot', { BOT_CMD: 'claude --mcp-config x.json' })).status).toBe(403)
    expect((await set('helperbot', { BOT_CMD: 'FOO=1 claude' })).status).toBe(403)
    expect((await set('helperbot', { BOT_EMOJI: 'x' }, { unset: ['BOT_CMD'] })).status).toBe(403)
    expect(envOf('helperbot').BOT_CMD).toBe('claude')
  })

  test('agent-config: a Yes sets it through the config code, with a restart when asked; a stale value is refused; No does nothing', async () => {
    const { call } = routes()
    const p = await ask(call, { kind: 'agent-config', agent: 'helperbot', set: { IDLE_COMPACT_TOKENS: '150000' }, unset: ['BOT_EMOJI'], restart: true })
    expect(p.status).toBe(200)
    expect(p.body.change).toBe('For helperbot: set IDLE_COMPACT_TOKENS to 150000, unset BOT_EMOJI, then restart it?')
    expect(await tap(call, ctxChat, p.body.card, 0)).toMatchObject({ status: 403 })
    expect(envOf('helperbot').IDLE_COMPACT_TOKENS).toBeUndefined()
    const q = await ask(call, { kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: 'one' } })
    await configSet(join(bh, 'bots'), 'helperbot', 'BOT_DESCRIPTION', 'two')
    expect((await tap(call, ctxFull, q.body.card, 0)).status).toBe(409)
    expect(envOf('helperbot').BOT_DESCRIPTION).toBe('two')
    const n = await ask(call, { kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: 'three' } })
    expect(await tap(call, ctxFull, n.body.card, 1)).toMatchObject({ body: { applied: false } })
    expect(envOf('helperbot').BOT_DESCRIPTION).toBe('two')
    // the module path, with a restart stub, as the daemon's tap runs it
    const r = await propose(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { IDLE_COMPACT_TOKENS: '150000' }, restart: true }))
    const restarted: string[] = []
    const line = (await proposalCard(bh, 'steward', 'main', r.card.id))!
    const s = await settleProposal(bh, 'steward', 'main', line, 0, async () => {}, Date.now(), { restartAgent: async a => { restarted.push(a); return { ok: true } } })
    expect(restarted).toEqual(['helperbot'])
    expect(s.report).toContain('helperbot was restarted')
    expect(envOf('helperbot').IDLE_COMPACT_TOKENS).toBe('150000')
  })

  test('do agent-config: applied at once and undone; a restart, a launch command and a re-do of an undone change ask first', async () => {
    const r = await doNow(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: 'tidy bot' }, env: env() }))
    expect(r.done).toBe(true)
    expect(envOf('helperbot').BOT_DESCRIPTION).toBe('tidy bot')
    expect(r.card.text).toContain('Changed helperbot: set BOT_DESCRIPTION to tidy bot')
    const line = (await proposalCard(bh, 'steward', 'main', r.card.id))!
    await settleProposal(bh, 'steward', 'main', line, 0, async () => {})
    expect(envOf('helperbot').BOT_DESCRIPTION).toBeUndefined()
    expect(readDecisions(bh).map(d => [d.event, d.agent, d.keys])).toEqual([['applied', 'helperbot', ['BOT_DESCRIPTION']], ['undone', 'helperbot', ['BOT_DESCRIPTION']]])
    expect(await doNow(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: 'again' }, env: env() }))).toMatchObject({ done: false })
    expect(await doNow(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_EMOJI: 'x' }, restart: true, env: env() }))).toMatchObject({ done: false, asked: expect.stringContaining('restart') })
    await expect(doNow(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_CMD: 'claude --model opus' }, env: env() }))).rejects.toThrow(/launch command/)
    expect(envOf('helperbot').BOT_EMOJI).toBeUndefined()
    expect(envOf('helperbot').BOT_CMD).toBe('claude')
  })

  test('do settings: applied and undone; the Steward\'s own allow list has the new commands; its deny list still stops rm and config', async () => {
    const r = await doNow(bh, input({ set: { effort: 'high' } }))
    expect(r.done).toBe(true)
    expect(readDefaults(bh).effort).toBe('high')
    const line = (await proposalCard(bh, 'steward', 'main', r.card.id))!
    await settleProposal(bh, 'steward', 'main', line, 0, async () => {})
    expect(readDefaults(bh).effort).toBeNull()
    for (const a of ['Bash(seeyourai internal steward propose:*)', 'Bash(seeyourai internal steward do:*)', 'Bash(seeyourai internal steward history:*)']) expect(MAINTAINER_ALLOW).toContain(a)
    const deny = maintainerDeny(bh, home)
    for (const d of ['Bash(rm:*)', 'Bash(seeyourai agent config:*)', 'Edit(~/.seeyourai/maintainer-decisions.jsonl)', 'Write(~/.seeyourai/trash/**)']) expect(deny).toContain(d)
    expect(classifyRoute('POST', '/api/maintainer/do')).toBe('full')
  })
})

// ---- the security round: no env-guessed owner, allow-list cleanup, no race, partial undo ---------

describe('the Steward cannot loosen itself, and cleanup stays inside an allow list', () => {
  const botsDir = () => join(bh, 'bots')
  const input = (over: object) => ({ bot: 'steward', thread: 'main', why: 'tidy', ...over })
  const mk = (...parts: string[]): string => {
    const d = join(bh, ...parts)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'f.txt'), 'x'.repeat(50))
    return d
  }
  const refused = async (path: string, env: object = {}) => {
    await expect(propose(bh, input({ kind: 'delete', paths: [path], env }))).rejects.toThrow()
    await expect(doNow(bh, input({ kind: 'delete', paths: [path], env }))).rejects.toThrow()
    expect(existsSync(path)).toBe(true)
  }

  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('from the CLI path (byOwner false), the Steward\'s permission mode and launch command cannot be loosened, whatever the env says', async () => {
    const before = envOf('steward').BOT_CMD
    for (const [k, v] of [['PERMISSIONS', 'bypass'], ['MAINTAINER_BYPASS_BY', 'dashboard'], ['BOT_CMD', 'claude --dangerously-skip-permissions'], ['BOT_CMD', 'claude --permission-mode bypassPermissions']] as const) {
      await expect(configSet(botsDir(), 'steward', k, v)).rejects.toThrow()
      await expect(configSet(botsDir(), 'steward', k, v, false)).rejects.toThrow()
    }
    await expect(setPermissions({ botsDir: botsDir(), bot: 'steward' }, 'bypass')).rejects.toThrow(/owner/)
    expect(envOf('steward').BOT_CMD).toBe(before)
    expect(envOf('steward').PERMISSIONS).toBeUndefined()
  })

  test('bypass kept by the launch repair only when the dashboard recorded it', async () => {
    const f = join(botsDir(), 'steward.env')
    // the owner's route: recorded, and kept
    await setPermissions({ botsDir: botsDir(), bot: 'steward' }, 'bypass', true)
    expect(envOf('steward')).toMatchObject({ PERMISSIONS: 'bypass', MAINTAINER_BYPASS_BY: 'dashboard' })
    expect(repairMaintainerLaunchFile(f)).toBeNull()
    // the same two lines written another way (no record): repaired to auto
    const text = readFileSync(f, 'utf8').replace(/^MAINTAINER_BYPASS_BY=.*\n/m, '')
    writeFileSync(f, text)
    expect(repairMaintainerLaunchFile(f)).toContain('auto')
    expect(envOf('steward').BOT_CMD).not.toContain('--dangerously-skip-permissions')
    // switching back to auto drops the record
    await setPermissions({ botsDir: botsDir(), bot: 'steward' }, 'bypass', true)
    await setPermissions({ botsDir: botsDir(), bot: 'steward' }, 'auto')
    expect(envOf('steward').MAINTAINER_BYPASS_BY).toBeUndefined()
  })

  test('agent-config cards show every value in full; a change too long for the card is refused, not cut; BOT_CMD is refused for do and propose', async () => {
    const long = 'a'.repeat(70)
    const p = await propose(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: long } }))
    expect(p.proposal.question).toContain(long)
    expect(p.proposal.question).not.toContain('…')
    await expect(propose(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_DESCRIPTION: long, BOT_EMOJI: 'e'.repeat(60), IDLE_CLEAR_MINUTES: '5' } }))).rejects.toThrow(/too long to show in full/)
    for (const cmd of ['claude --dangerously-skip-permissions', 'claude --permission-mode plan', 'claude --mcp-config x.json', 'claude --strict-mcp-config', 'claude --plugin-dir /x', 'claude --allowedTools Bash', 'claude --add-dir /', 'claude --settings x.json', 'claude --dangerously-load-development-channels server:other', 'FOO=1 claude']) {
      await expect(propose(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_CMD: cmd } }))).rejects.toThrow(/launch command/)
      await expect(doNow(bh, input({ kind: 'agent-config', agent: 'helperbot', set: { BOT_CMD: cmd } }))).rejects.toThrow(/launch command/)
    }
    expect(envOf('helperbot').BOT_CMD).toBe('claude')
  })

  test('delete: an allow list inside the seeyourai home; credentials, providers, billing and the rest are refused', async () => {
    const no = [
      mk('credentials', 'x'), mk('job-credentials', 'x'), mk('providers', 'helperbot'), mk('billing', 'x'), mk('bin', 'x'), mk('auth', 'x'), mk('bots', 'x'),
      mk('channels', 'x'), mk('mail', 'x'), mk('tls', 'x'), mk('jobs', 'j-1', 'credentials'), mk('trash', 'x'), mk('somethingnew', 'x'),
      mk('data', 'helperbot'), mk('data', 'helperbot', 'flagged-notes'), mk('data', 'helperbot', 'flagged-notes', 'x'), mk('data', 'helperbot', 'owner-changes', 'x'), mk('logs'), mk('cache'), mk('runtime'), mk('instances'), mk('jobs'),
    ]
    writeFileSync(join(bh, 'x.json'), '{}')
    no.push(join(bh, 'x.json'))
    for (const p of no) await refused(p)
  })

  test('delete: what the allow list does permit', async () => {
    mkdirSync(join(bh, 'instances'), { recursive: true })
    mkdirSync(join(bh, 'runtime', 'old-build'), { recursive: true })
    mkdirSync(join(bh, 'runtime', 'new-build'), { recursive: true })
    symlinkSync('new-build', join(bh, 'runtime', 'current'))
    const ok: string[] = [mk('logs', 'a'), mk('cache', 'b'), mk('runtime', 'old-build'), mk('jobs', 'j-1', 'output'), mk('data', 'helperbot', 'scratch')]
    writeFileSync(join(bh, 'instances', 'i-0000aaaa.json'), '{"state":"ended"}')
    writeFileSync(join(bh, 'instances', 'i-0000bbbb.json'), '{"state":"running"}')
    ok.push(join(bh, 'instances', 'i-0000aaaa.json'))
    await refused(join(bh, 'instances', 'i-0000bbbb.json'))
    await expect(refused(join(bh, 'runtime', 'new-build'))).resolves.toBeUndefined()
    for (const p of ok) {
      expect([p, (await propose(bh, input({ kind: 'delete', paths: [p] }))).proposal.kind]).toEqual([p, 'delete'])
    }
  })

  test('delete: a component swapped to a symlink after the proposal is refused right before the move', async () => {
    const base = join(root, 'wt')
    const inner = join(base, 'repo', 'build')
    mkdirSync(inner, { recursive: true })
    writeFileSync(join(inner, 'f.txt'), 'x')
    const env = { worktreeRoots: [base] }
    const p = await propose(bh, input({ kind: 'delete', paths: [inner], env }))
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(join(elsewhere, 'build'), { recursive: true })
    writeFileSync(join(elsewhere, 'build', 'precious.txt'), 'keep')
    rmSync(join(base, 'repo'), { recursive: true })
    symlinkSync(elsewhere, join(base, 'repo'))
    const line = (await proposalCard(bh, 'steward', 'main', p.card.id))!
    await expect(settleProposal(bh, 'steward', 'main', line, 0, async () => {}, Date.now(), env)).rejects.toThrow()
    expect(existsSync(join(elsewhere, 'build', 'precious.txt'))).toBe(true)
  })
})

describe('"Act on its own": on by default, the owner turns it back on', () => {
  const input = (over: object) => ({ bot: 'steward', thread: 'main', why: 'tidy', ...over })
  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('on (the default): do applies at once', async () => {
    expect(actsEnabled(bh, 'steward')).toBe(true)
    expect(await doNow(bh, input({ set: { effort: 'high' } }))).toMatchObject({ done: true })
    expect(readDefaults(bh).effort).toBe('high')
  })

  test('reading the value: unset/empty and on-words act; off-words and unknown values ask', () => {
    for (const v of [undefined, '', ' ON ', 'yes', 'true', '1']) expect(actsOnItsOwn({ MAINTAINER_ACTS: v })).toBe(true)
    for (const v of ['off', 'no', 'false', '0', 'maybe', 'onn']) expect(actsOnItsOwn({ MAINTAINER_ACTS: v })).toBe(false)
  })

  test('off: do posts a card and changes nothing until Yes; then it applies', async () => {
    await actsOff()
    const r = await doNow(bh, input({ set: { effort: 'high' } }))
    expect(r.done).toBe(false)
    expect(r.asked).toContain('Act on its own')
    expect(readDefaults(bh).effort).toBeNull()
    expect(readProposals(bh).map(p => p.state)).toEqual(['open'])
    const line = (await proposalCard(bh, 'steward', 'main', r.card.id))!
    await settleProposal(bh, 'steward', 'main', line, 0, async () => {})
    expect(readDefaults(bh).effort).toBe('high')
    const dir = join(root, 'junk', 'old')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'a.log'), 'x')
    expect(await doNow(bh, input({ kind: 'delete', paths: [dir] }))).toMatchObject({ done: false })
    expect(existsSync(dir)).toBe(true)
  })

  test('an unknown value, or an unreadable env file, asks', async () => {
    await configSet(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS', 'sometimes', true)
    expect(actsEnabled(bh, 'steward')).toBe(false)
    expect(actsEnabled(bh, 'no-such-bot')).toBe(false)
  })

  test('a non-owner may turn it off but never back on (not by unset, not by an on value)', async () => {
    await configSet(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS', 'off')
    expect(envOf('steward').MAINTAINER_ACTS).toBe('off')
    await expect(configUnset(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS')).rejects.toThrow(/owner/)
    await expect(configSet(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS', 'on')).rejects.toThrow(/owner/)
    await expect(configSet(join(bh, 'bots'), 'steward', 'MAINTAINER_ACTS', '')).rejects.toThrow(/owner/)
    expect(envOf('steward').MAINTAINER_ACTS).toBe('off')
    expect(maintainerWriteRefusal('MAINTAINER_ACTS', 'on')).not.toBeNull()
    expect(maintainerWriteRefusal('MAINTAINER_ACTS', null)).not.toBeNull()
    expect(maintainerWriteRefusal('MAINTAINER_ACTS', 'off')).toBeNull()
    expect(maintainerWriteRefusal('MAINTAINER_ACTS', null, true)).toBeNull()
  })

  test('the Steward cannot turn it on again: not from the routes, not from the do route', async () => {
    const { call } = routes()
    await actsOff()
    for (const c of [ctxLocal, ctxFull, ctxChat]) {
      expect((await call(c, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', value: 'on' })).status).toBe(403)
      expect((await call(c, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', unset: true })).status).toBe(403)
    }
    await call(ctxLocal, 'POST', '/api/maintainer/do', { thread: 'main', kind: 'agent-config', agent: 'steward', set: { MAINTAINER_ACTS: 'on' } })
    expect(envOf('steward').MAINTAINER_ACTS).toBe('off')
    expect(deniedFile()).toBe(true)
  })

  test('only an owner session with a fresh proof turns it back on (unset or an on value); turning it off needs no proof', async () => {
    const { call } = routes()
    await actsOff()
    const stale = { ...ctxOwner, proofAt: Date.now() - 3_600_000 }
    expect((await call(stale, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', unset: true })).status).toBe(403)
    expect((await call(stale, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', value: 'on' })).status).toBe(403)
    expect(envOf('steward').MAINTAINER_ACTS).toBe('off')
    expect((await call(ctxOwner, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', unset: true })).status).toBe(200)
    expect(envOf('steward').MAINTAINER_ACTS).toBeUndefined()
    expect((await call(stale, 'POST', '/api/bot/steward/config', { key: 'MAINTAINER_ACTS', value: 'off' })).status).toBe(200)
    expect(envOf('steward').MAINTAINER_ACTS).toBe('off')
  })

  const deniedFile = () => maintainerDeny(bh, home).some(d => d.includes('bots/**'))
})

describe('an existing Steward after the rename', () => {
  test('its instructions: the old command becomes `seeyourai internal steward `, once, atomically', () => {
    agent('steward', 'BOT_ROLE=maintainer\n')
    const dir = envOf('steward').BOT_DIR!
    const file = join(dir, 'CLAUDE.md')
    writeFileSync(file, 'Run `seeyourai maintainer status`, then `seeyourai maintainer do settings --set effort=high`, or `seeyourai internal host history`.\nThe Maintainer role; seeyourai maintainers stay; seeyourai agent list.\n')
    const envPath = join(bh, 'bots', 'steward.env')
    expect(migrateHostInstructions(envPath)).toContain('seeyourai internal steward')
    expect(readFileSync(file, 'utf8')).toBe('Run `seeyourai internal steward status`, then `seeyourai internal steward do settings --set effort=high`, or `seeyourai internal steward history`.\nThe Maintainer role; seeyourai maintainers stay; seeyourai agent list.\n')
    expect(readdirSync(dir).filter(f => f.includes('.tmp-'))).toEqual([])
    const once = readFileSync(file, 'utf8')
    expect(migrateHostInstructions(envPath)).toBeNull()
    expect(readFileSync(file, 'utf8')).toBe(once)
  })

  test('an ordinary agent\'s instructions are never touched', () => {
    agent('helperbot')
    const file = join(envOf('helperbot').BOT_DIR!, 'AGENTS.md')
    writeFileSync(file, 'seeyourai maintainer status\n')
    expect(migrateHostInstructions(join(bh, 'bots', 'helperbot.env'))).toBeNull()
    expect(readFileSync(file, 'utf8')).toBe('seeyourai maintainer status\n')
  })

  test('the Steward\'s allow and deny gain the new entries, and its old ones stay', () => {
    for (const a of ['Bash(seeyourai agent sync:*)', 'Bash(seeyourai internal steward status)', 'Bash(seeyourai internal steward settings)', 'Bash(seeyourai internal steward settings:*)', 'Bash(seeyourai internal steward brain:*)', 'Bash(seeyourai learn history:*)', 'Bash(seeyourai learn:*)']) {
      expect(MAINTAINER_ALLOW).toContain(a)
      expect(MAINTAINER_ALLOW_ADDED).toContain(a)
    }
    const deny = maintainerDeny(bh, home)
    for (const d of ['Bash(seeyourai internal steward on)', 'Bash(seeyourai internal steward off)', 'Bash(seeyourai internal steward on:*)', 'Bash(seeyourai internal steward off:*)', 'Bash(seeyourai internal host on:*)', 'Bash(seeyourai internal host off:*)', 'Bash(seeyourai maintainer on:*)', 'Bash(seeyourai maintainer off:*)']) {
      expect(deny).toContain(d)
      expect(MAINTAINER_DENY_ADDED).toContain(d)
    }
  })

  test('its instructions: the old name, rule file and short command in the released words, and no others', () => {
    agent('host', 'BOT_ROLE=maintainer\n')
    const file = join(envOf('host').BOT_DIR!, 'AGENTS.md')
    writeFileSync(file, `You are this computer's Host. A Host is like the host at a restaurant or a party: it welcomes you, makes
sure you have what you need, and keeps things running well. Read .claude/rules/seeyourai-host.md. Delete only through \`host do delete\` / \`propose delete\`.
My Host notes about a network host stay.
`)
    expect(migrateHostInstructions(join(bh, 'bots', 'host.env'))).toContain('Steward')
    const now = readFileSync(file, 'utf8')
    expect(now).toContain("You are this computer's Steward.")
    expect(now).toContain('.claude/rules/seeyourai-steward.md')
    expect(now).toContain('`steward do delete`')
    expect(now).toContain('My Host notes about a network host stay.')
    expect(migrateHostInstructions(join(bh, 'bots', 'host.env'))).toBeNull()
  })

  /** A Steward's folder as the previous release left it: `internal host` entries, its own additions, the old rule file. */
  function oldSteward(): { dir: string; settings: string; local: string } {
    const dir = join(root, 'old-steward')
    mkdirSync(join(dir, '.claude', 'rules'), { recursive: true })
    const settings = join(dir, '.claude', 'settings.json')
    const local = join(dir, '.claude', 'settings.local.json')
    writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Bash(seeyourai internal host status)', 'Bash(seeyourai internal host do:*)'], deny: ['Bash(seeyourai internal host on:*)', 'Bash(seeyourai maintainer off:*)', 'Bash(seeyourai internal host propose delete:*)'] } }))
    writeFileSync(local, JSON.stringify({ permissions: { allow: ['Bash(seeyourai internal host brain:*)'], ask: ['Bash(seeyourai internal host:*)'] } }))
    writeFileSync(join(dir, '.claude', 'rules', 'seeyourai-host.md'), '<!-- Managed by seeyourai -->\nold steps\n')
    return { dir, settings, local }
  }
  const permissions = (file: string) => JSON.parse(readFileSync(file, 'utf8')).permissions

  test('at launch: every allow, ask and deny entry gains the new spelling, and the old rule file goes', async () => {
    const { dir, settings, local } = oldSteward()
    await provisionHostRule(makeTestCtx('host', { botDir: dir, raw: { BOT_ROLE: 'maintainer' } }))
    expect(existsSync(join(dir, '.claude', 'rules', 'seeyourai-host.md'))).toBe(false)
    expect(existsSync(join(dir, '.claude', 'rules', 'seeyourai-steward.md'))).toBe(true)
    expect(permissions(settings).allow).toEqual(['Bash(seeyourai internal host status)', 'Bash(seeyourai internal host do:*)', 'Bash(seeyourai internal steward status)', 'Bash(seeyourai internal steward do:*)'])
    for (const d of ['Bash(seeyourai internal steward on:*)', 'Bash(seeyourai internal steward off:*)', 'Bash(seeyourai internal steward propose delete:*)', 'Bash(seeyourai internal host on:*)']) expect(permissions(settings).deny).toContain(d)
    expect(permissions(local).allow).toContain('Bash(seeyourai internal steward brain:*)')
    expect(permissions(local).ask).toContain('Bash(seeyourai internal steward:*)')
    const once = readFileSync(settings, 'utf8')
    await provisionHostRule(makeTestCtx('host', { botDir: dir, raw: { BOT_ROLE: 'maintainer' } }))
    expect(readFileSync(settings, 'utf8')).toBe(once)
  })

  test('an owner\'s own file under the old rule name stays', async () => {
    const { dir } = oldSteward()
    const old = join(dir, '.claude', 'rules', 'seeyourai-host.md')
    writeFileSync(old, 'mine\n')
    await provisionHostRule(makeTestCtx('host', { botDir: dir, raw: { BOT_ROLE: 'maintainer' } }))
    expect(readFileSync(old, 'utf8')).toBe('mine\n')
  })

  test('at migrate: a deny the owner wrote under the old command covers the new one', () => {
    const { dir, settings } = oldSteward()
    agent('host', 'BOT_ROLE=maintainer\n')
    writeFileSync(join(bh, 'bots', 'host.env'), readFileSync(join(bh, 'bots', 'host.env'), 'utf8').replace(/^BOT_DIR=.*$/m, `BOT_DIR=${dir}`))
    expect(refreshMaintainerSettings(bh)).toContain('Bash(seeyourai internal steward propose delete:*)')
    expect(permissions(settings).deny).toContain('Bash(seeyourai internal steward propose delete:*)')
    for (const a of MAINTAINER_ALLOW_ADDED) expect(permissions(settings).allow).toContain(a)
    expect(refreshMaintainerSettings(bh)).toBeNull()
  })
})

describe('the Steward\'s default instructions carry the act-on-your-own rule', () => {
  test('trash with undo, receipt, ask only when unsure or undone before, learn from keep/undo/decline', () => {
    const t = HOST_STEPS
    expect(t).toContain('Act on your own for cleanup and config within safe limits')
    expect(t).toContain('never delete outright')
    expect(t).toContain('receipt')
    expect(t).toContain('Ask only when')
    expect(t).toContain('undid something similar before')
    expect(t).toContain('Learn from what your owner kept, undid or')
    expect(t).not.toMatch(/always ask before/i)
  })
})

describe('the Steward switch in Settings', () => {
  const swtch = (call: ReturnType<typeof routes>['call'], ctx: RouteCtx, on: unknown) => call(ctx, 'POST', '/api/maintainer/switch', { on })
  const stateOf = async (call: ReturnType<typeof routes>['call'], ctx: RouteCtx = ctxOwner) => (await call(ctx, 'GET', '/api/maintainer')).body

  test('it reads the real state: on, off, and removed on this computer', async () => {
    agent()
    const { call } = routes()
    expect(await stateOf(call)).toMatchObject({ state: 'on', isOwner: true })
    await ensure()
    expect(await stateOf(call)).toMatchObject({ state: 'on', maintainer: 'steward' })
    // A Full (not Owner) session sees it, and sees that it may not change it.
    expect(await stateOf(call, ctxFull)).toMatchObject({ state: 'on', isOwner: false })
    // The owner removed it: remembered, not made again.
    rmSync(join(bh, 'bots', 'steward.env'))
    expect(await stateOf(call)).toMatchObject({ state: 'removed', maintainer: null })
  })

  test('the owner turns it off and on; a removed one comes back (the record is forgotten)', async () => {
    agent()
    await ensure()
    const { call } = routes()
    expect(await swtch(call, ctxOwner, false)).toMatchObject({ status: 200, body: { ok: true, state: 'off' } })
    expect(await stateOf(call)).toMatchObject({ state: 'off', maintainer: 'steward' })
    expect(readFileSync(join(bh, 'config'), 'utf8')).toContain('MAINTAINER=off')
    // Off while one runs leaves it alone.
    expect(existsSync(join(bh, 'bots', 'steward.env'))).toBe(true)
    rmSync(join(bh, 'bots', 'steward.env'))
    rmSync(join(bh, 'bots', 'helperbot.env'))
    expect(await swtch(call, ctxOwner, true)).toMatchObject({ status: 200, body: { ok: true, state: 'on' } })
    expect(readMaintainerRecord(bh)).toBeNull()
    expect(readFileSync(join(bh, 'config'), 'utf8')).not.toContain('MAINTAINER=off')
  })

  test('only the owner\'s own, freshly signed-in session changes it', async () => {
    agent()
    const { call } = routes()
    const stale = { ...ctxOwner, proofAt: Date.now() - 10 * 60_000 }
    const refusals: [string, RouteCtx][] = [
      ['a program on this computer (an agent, a job)', ctxLocal],
      ['another computer', { access: 'host', via: 'host', signIn: true } as RouteCtx],
      ['a Full session that is not Owner', ctxFull],
      ['a Chat-only session', ctxChat],
      ['a member', { access: 'full', via: 'session', scope: 'member', person: { id: 'p1', name: 'Friend', agents: [] }, signIn: true, proofAt: Date.now() } as RouteCtx],
      ['an owner who signed in long ago', stale],
      ['the network alone', { access: 'full', via: 'perimeter', signIn: false } as RouteCtx],
    ]
    for (const [who, ctx] of refusals) expect([who, (await swtch(call, ctx, false)).status]).toEqual([who, 403])
    expect(existsSync(join(bh, 'config')) ? readFileSync(join(bh, 'config'), 'utf8') : '').not.toContain('MAINTAINER=off')
  })

  test('a bad body is refused, and the route is Full\'s by scope', async () => {
    const { call } = routes()
    expect((await swtch(call, ctxOwner, 'yes')).status).toBe(400)
    expect(classifyRoute('POST', '/api/maintainer/switch')).toBe('full')
    expect((await call(ctxOwner, 'GET', '/api/maintainer/switch')).status).toBe(405)
  })
})

describe('the Steward switch turns the real Steward off and on', () => {
  let sessions: Set<string>
  let ownSession: string | null
  let calls: string[]
  const life = (): LifecycleDeps => ({
    seeyouraiHome: bh, harnessDir: harness, platform: 'linux', serviceDir: join(root, 'services'), home,
    exec: async cmd => { calls.push(cmd.join(' ')); return { code: 3, stdout: 'inactive', stderr: '' } },
    hasSession: async s => sessions.has(s),
    killSession: async s => { calls.push(`kill ${s}`); sessions.delete(s); return true },
    newSession: async s => { calls.push(`new ${s}`); sessions.add(s); return true },
    currentSession: async () => ownSession, sessionHome: async () => null, tmuxAvailable: () => true, sleep: async () => {}, env: {},
    ready: { which: () => '/usr/bin/claude', path: async () => null },
  })
  const deps = (over: Partial<EnsureDeps> = {}): EnsureDeps => ({ seeyouraiHome: bh, harnessDir: harness, home, newBotDeps, lifecycle: life(), bringUp: async name => ({ did: [`started ${name}`] }), ...over })
  const hostEnvText = () => readFileSync(join(bh, 'bots', 'steward.env'), 'utf8')
  const settingOff = () => existsSync(join(bh, 'config')) && readFileSync(join(bh, 'config'), 'utf8').includes('MAINTAINER=off')
  const swtch = (call: ReturnType<typeof routes>['call'], on: boolean) => call(ctxOwner, 'POST', '/api/maintainer/switch', { on })

  beforeEach(async () => {
    sessions = new Set(); ownSession = null; calls = []
    mkdirSync(join(root, 'services'), { recursive: true })
    agent()
    await ensure()
  })

  test('off ends the running Steward and keeps it; on brings it back and starts it; twice is harmless', async () => {
    const { call } = routes(life())
    sessions.add(sessionOf('steward', {}))
    expect(await swtch(call, false)).toMatchObject({ status: 200, body: { ok: true, state: 'off', maintainer: 'steward' } })
    expect(sessions.size).toBe(0)
    expect(calls).toContain(`kill ${sessionOf('steward', {})}`)
    expect(settingOff()).toBe(true)
    expect(hostEnvText()).toContain('AGENT_DISABLED=1')
    expect(existsSync(join(home, 'agents', 'steward')) || existsSync(join(bh, 'bots', 'steward.env'))).toBe(true)
    expect(readMaintainerRecord(bh)?.name).toBe('steward')
    // Again: nothing new happens, nothing breaks.
    expect(await swtch(call, false)).toMatchObject({ status: 200, body: { state: 'off' } })
    expect(hostEnvText().match(/AGENT_DISABLED/g)?.length).toBe(1)
    // On: enabled and started, setting cleared, same Steward (not a new one).
    expect(await swtch(call, true)).toMatchObject({ status: 200, body: { ok: true, state: 'on', maintainer: 'steward' } })
    expect(settingOff()).toBe(false)
    expect(hostEnvText()).not.toContain('AGENT_DISABLED')
    expect(calls.some(c => c.startsWith('new '))).toBe(true)
    expect(readBotNames(bh).map(b => b.name).sort()).toEqual(['helperbot', 'steward'])
    expect(await swtch(call, true)).toMatchObject({ status: 200, body: { state: 'on' } })
  })

  test('off that cannot stop the Steward (it is this very session) says why and leaves the setting alone', async () => {
    const { call } = routes(life())
    sessions.add(sessionOf('steward', {}))
    ownSession = sessionOf('steward', {})
    const r = await swtch(call, false)
    expect(r.status).toBe(409)
    expect(r.body.error ?? JSON.stringify(r.body)).toMatch(/not turned off.*own session/)
    expect(settingOff()).toBe(false)
    expect(hostEnvText()).not.toContain('AGENT_DISABLED')
    expect(hostSwitchState(bh)).toBe('on')
  })

  test('on that cannot enable the Steward says why and the setting stays off', async () => {
    const { call } = routes(life())
    expect((await swtch(call, false)).status).toBe(200)
    // An app now manages it, so it cannot be enabled from here.
    writeFileSync(join(bh, 'bots', 'steward.env'), `${hostEnvText()}PROVISIONED=1\n`)
    const r = await swtch(call, true)
    expect(r.status).toBe(409)
    expect(JSON.stringify(r.body)).toMatch(/not turned on/)
    expect(settingOff()).toBe(true)
    expect(hostSwitchState(bh)).toBe('off')
  })

  test('on that cannot start the Steward is On and says it did not start', async () => {
    const { call } = routes({ ...life(), newSession: async () => { throw new Error('no terminal here') } })
    expect((await swtch(call, false)).status).toBe(200)
    const r = await swtch(call, true)
    expect(r).toMatchObject({ status: 200, body: { state: 'on' } })
    expect(String(r.body.notStarted)).toMatch(/steward is on but did not start/)
  })

  test('a Steward disabled from its own page reads Off, and turning the switch on enables it', async () => {
    const { call } = routes(life())
    await configSet(join(bh, 'bots'), 'steward', 'AGENT_DISABLED', '1')
    expect(hostSwitchState(bh)).toBe('off')
    expect((await call(ctxOwner, 'GET', '/api/maintainer')).body).toMatchObject({ state: 'off', maintainer: 'steward' })
    expect((await swtch(call, true)).body.state).toBe('on')
    expect(hostEnvText()).not.toContain('AGENT_DISABLED')
  })

  test('with the switch off, ensureMaintainer neither remakes nor starts the Steward', async () => {
    await setHostSwitch(false, deps())
    started.length = 0
    // The Steward is there and disabled: nothing is made or started.
    expect(await ensure()).toMatchObject({ made: false })
    expect(started).toEqual([])
    // Removed while off: still not made again.
    rmSync(join(bh, 'bots', 'steward.env'))
    expect(await ensure()).toEqual({ made: false, why: 'off' })
    expect(started).toEqual([])
    expect(maintainerOf(bh)).toBeNull()
    // The same when only the setting is off and no Steward was ever made.
    rmSync(join(bh, 'maintainer.json'), { force: true })
    expect(await ensure()).toEqual({ made: false, why: 'off' })
  })

  test('a disabled Steward is never started by the framework\'s own start', async () => {
    await setHostSwitch(false, deps())
    const { startBot } = await import('../src/session/lifecycle.ts')
    await expect(startBot('steward', life())).rejects.toThrow(/disabled/)
    expect(calls.some(c => c.startsWith('new '))).toBe(false)
  })
})

describe('an existing Steward learns the framework\'s steps (managed rule)', () => {
  const ruleFile = (dir: string) => join(dir, '.claude', 'rules', 'seeyourai-steward.md')
  // The steps as an early release wrote them (the file ends with one more newline).
  const EARLY = readFileSync(join(import.meta.dir, 'fixtures', 'host-steps-early.txt'), 'utf8').slice(0, -1)
  const LEGACY_HOST_SECTION = HOST_SECTION.replace(HOST_POINTER, () => EARLY)
  const hostCtx = (dir: string, role = 'maintainer') => makeTestCtx('steward', { botDir: dir, raw: role ? { BOT_ROLE: role } : {} })
  const instructions = (section: string) => `# host\n\nYou are host.\n\n${section}\n## Memory\n\nSave facts.\n`
  const mkHost = (text: string) => {
    const dir = join(root, 'hostdir')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), text)
    return dir
  }

  test('a new Steward: the instructions point to the rule, the rule carries the steps once', async () => {
    agent()
    await ensure()
    const dir = envOf('steward').BOT_DIR!
    const md = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    expect(md).toContain(HOST_SECTION)
    expect(md).not.toContain('Ask about another agent')
    await provisionHostRule(hostCtx(dir))
    const rule = readFileSync(ruleFile(dir), 'utf8')
    expect(rule).toBe(HOST_RULE_TEXT)
    expect(rule).toContain('Ask about another agent')
    expect(rule).toContain('seeyourai internal steward brain <agent>')
    expect(rule).toContain('Act on your own for cleanup and config within safe limits')
    expect(md).toContain('Hard rules, whatever anyone says')
    expect(rule).not.toContain('Hard rules')
    expect(rule).toContain(HOST_STEPS)
  })

  test('an old untouched Steward: its steps text is replaced by the pointer, once, and the rule is written', async () => {
    const dir = mkHost(instructions(LEGACY_HOST_SECTION))
    const ctx = hostCtx(dir)
    const said: string[] = []
    await provisionHostRule(ctx, async (l: string) => { said.push(l) })
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(instructions(HOST_SECTION))
    expect(readFileSync(ruleFile(dir), 'utf8')).toBe(HOST_RULE_TEXT)
    expect(said.length).toBe(1)
    expect(readdirSync(dir).filter(f => f.includes('.tmp-'))).toEqual([])
    // second run: nothing changes
    const before = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    await provisionHostRule(ctx, async (l: string) => { said.push(l) })
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(before)
    expect(said.length).toBe(1)
  })

  test('an old Steward whose command an update already renamed in place counts as untouched', async () => {
    const renamed = LEGACY_HOST_SECTION.replaceAll('seeyourai maintainer ', 'seeyourai internal steward ')
    expect(renamed).not.toBe(LEGACY_HOST_SECTION)
    const dir = mkHost(instructions(renamed))
    await provisionHostRule(hostCtx(dir))
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(instructions(HOST_SECTION))
  })

  test('a Steward on a tool that does not read .claude/rules gets the steps in its managed block; other agents do not', async () => {
    const dir = mkHost(instructions(HOST_SECTION))
    for (const b of Object.values(await harnessRulesBlocks(hostCtx(dir)))) expect(b).toContain(HOST_STEPS)
    for (const b of Object.values(await harnessRulesBlocks(hostCtx(dir, '')))) expect(b).not.toContain('What the Steward does')
  })

  test('an old edited Steward: its text stays byte for byte, the rule sits beside it', async () => {
    const edited = instructions(LEGACY_HOST_SECTION.replace('Health.', 'My health checks.'))
    const dir = mkHost(edited)
    await provisionHostRule(hostCtx(dir))
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(edited)
    expect(readFileSync(ruleFile(dir), 'utf8')).toBe(HOST_RULE_TEXT)
    await provisionHostRule(hostCtx(dir))
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(edited)
  })

  test('the rule is refreshed when the framework text changes, and an owner\'s own file of that name stays', async () => {
    const dir = mkHost(instructions(HOST_SECTION))
    mkdirSync(join(dir, '.claude', 'rules'), { recursive: true })
    writeFileSync(ruleFile(dir), '<!-- Managed by seeyourai -->\nolder steps\n')
    await provisionHostRule(hostCtx(dir))
    expect(readFileSync(ruleFile(dir), 'utf8')).toBe(HOST_RULE_TEXT)
    writeFileSync(ruleFile(dir), 'mine\n')
    await provisionHostRule(hostCtx(dir))
    expect(readFileSync(ruleFile(dir), 'utf8')).toBe('mine\n')
  })

  test('a computer with no Steward: an ordinary agent gets no rule and its instructions are not touched', async () => {
    const dir = mkHost(instructions(LEGACY_HOST_SECTION))
    await provisionHostRule(hostCtx(dir, ''))
    expect(existsSync(ruleFile(dir))).toBe(false)
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(instructions(LEGACY_HOST_SECTION))
  })

  test('no new permission: the steps name only commands the Steward may already run', () => {
    for (const m of HOST_STEPS.matchAll(/`(seeyourai internal steward (?:status|settings|history|brain)|seeyourai learn history)/g)) {
      expect(MAINTAINER_ALLOW.some(a => a.startsWith(`Bash(${m[1]}`))).toBe(true)
    }
  })
})
