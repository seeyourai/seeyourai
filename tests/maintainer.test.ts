// The Maintainer (docs/MAINTAINER.md): made once per install, owner only, and settings changed by a
// proposal the owner taps Yes on. Real files in a temp home; createBot runs for real against a stub
// harness folder (as tests/bot-new.test.ts does), nothing is started.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { findTemplate, templateNames } from '../src/lib/bot/bot-templates.ts'
import { installDefaultsLaunchCmd, inheritsPermissionMode } from '../src/lib/bot/install-defaults.ts'
import { configSet, configUnset } from '../src/commands/bots.ts'
import { applyChange } from '../src/commands/fleet-change.ts'
import { withFlagValue } from '../src/lib/bot/bot-cmd.ts'
import { maintainerCmdLoosens, maintainerLaunchCmd, maintainerDeny, MAINTAINER_ALLOW, MAINTAINER_READ_ALLOW, MAINTAINER_FIND_DENY, maintainerNameFor, maintainerSettingsJson, maintainerWriteRefusal } from '../src/lib/bot/maintainer-role.ts'
import { maintainerOf, readMaintainerRecord } from '../src/lib/bot/maintainer-store.ts'
import { createBot, type NewBotDeps, type NewBotRequest } from '../src/commands/bot-new.ts'
import { ensureMaintainer, refreshMaintainerSettings, repairMaintainerLaunch, repairMaintainerLaunchFile, type EnsureDeps } from '../src/commands/maintainer.ts'
import { changeText, propose, PROPOSAL_TTL_MS, PROPOSALS_FILE, proposalCard, readProposals, settleProposal } from '../src/commands/maintainer-proposals.ts'
import { readDefaults, writeDefaults } from '../src/commands/install-defaults.ts'
import { readThread } from '../src/commands/chat.ts'
import { personAgentsNow, resolvePersonAgents } from '../src/lib/access/people.ts'
import { readBotNames } from '../src/lib/bot/bot-username.ts'
import { leadNamed, setLeadBot } from '../src/lib/bot/lead-bot.ts'
import { mailSetup } from '../src/commands/mail-setup.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { createAppApi } from '../src/commands/app-api.ts'
import { createAppToken } from '../src/lib/access/app-tokens.ts'
import { authDir } from '../src/lib/access/auth-store.ts'
import { classifyRoute } from '../src/lib/access/scope-policy.ts'
import { parseSets } from '../src/cli/maintainer-cli.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'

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
const envOf = (name: string) => parseEnvFile(readFileSync(join(bh, 'bots', `${name}.env`), 'utf8'))

describe('made once', () => {
  test('no agent yet: nothing is made', async () => {
    expect(await ensure()).toEqual({ made: false, why: 'no-agents' })
    expect(maintainerOf(bh)).toBeNull()
  })

  test('made after the first agent, named maintainer: web chat only, its own permissions, not the lead', async () => {
    agent()
    writeFileSync(join(bh, 'config'), 'DEFAULT_START_AT_LOGIN=on\n')
    started.length = 0
    const r = await ensure()
    expect(r).toMatchObject({ made: true, name: 'maintainer', clash: null })
    // started like any agent, with the computer's start-at-login default
    expect(started).toEqual([{ name: 'maintainer', service: true }])
    const env = envOf('maintainer')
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
    expect(readMaintainerRecord(bh)).toMatchObject({ name: 'maintainer', id: env.BOT_ID })
    expect(leadNamed(bh)).toBe('')
  })

  test('running it again makes no second one', async () => {
    agent()
    await ensure()
    expect(await ensure()).toEqual({ made: false, why: 'exists', name: 'maintainer' })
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
    rmSync(join(bh, 'bots', 'maintainer.env'))
    expect(await ensure()).toEqual({ made: false, why: 'removed', name: 'maintainer' })
    expect(maintainerOf(bh)).toBeNull()
  })

  test('an ordinary agent already has the name: maintainer-2, and it says so; that agent is left alone', async () => {
    agent('maintainer')
    expect(await ensure()).toMatchObject({ made: true, name: 'maintainer-2', clash: 'maintainer' })
    expect(envOf('maintainer').BOT_ROLE).toBeUndefined()
    expect(envOf('maintainer-2').BOT_ROLE).toBe('maintainer')
  })

  test('maintainer and maintainer-2 both taken: maintainer-3', async () => {
    agent('maintainer')
    agent('maintainer-2')
    expect(await ensure()).toMatchObject({ made: true, name: 'maintainer-3', clash: 'maintainer' })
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
    expect(typeof findTemplate('maintainer')).toBe('string')
    agent()
    const r = { id: `bot_${'cd34'.repeat(8)}`, name: 'scout', purpose: 'Notes.', where: 'new', consent: true, role: 'maintainer', template: 'assistant' } as NewBotRequest
    await createBot(r, { seeyouraiHome: bh, harnessDir: harness, home, shortcut: null, ...newBotDeps })
    expect(envOf('scout').BOT_ROLE).toBeUndefined()
    expect(maintainerOf(bh)).toBeNull()
  })

  test('names: maintainer, then a free number', () => {
    expect(maintainerNameFor(() => false)).toEqual({ name: 'maintainer', clash: null })
    const taken = new Set(['maintainer', 'maintainer-2'])
    expect(maintainerNameFor(n => taken.has(n))).toEqual({ name: 'maintainer-3', clash: 'maintainer' })
  })
})

describe('pinned permissions', () => {
  test('the allow list is exactly this', () => {
    expect([...MAINTAINER_ALLOW]).toEqual([
      'mcp__web',
      ...MAINTAINER_READ_ALLOW,
      'Bash(seeyourai status)', 'Bash(seeyourai status:*)', 'Bash(seeyourai doctor)', 'Bash(seeyourai doctor --json)', 'Bash(seeyourai version)',
      'Bash(seeyourai daemon status)', 'Bash(seeyourai agent list)', 'Bash(seeyourai agent status:*)', 'Bash(seeyourai agent info:*)',
      'Bash(seeyourai agent brain-check:*)', 'Bash(seeyourai agent restart:*)', 'Bash(seeyourai update --check)', 'Bash(seeyourai update)',
      'Bash(seeyourai worker status)', 'Bash(seeyourai worker start)', 'Bash(seeyourai worker stop)',
      'Bash(seeyourai maintainer status)', 'Bash(seeyourai maintainer settings)', 'Bash(seeyourai maintainer propose:*)',
      'Bash(seeyourai maintainer brain:*)', 'Bash(seeyourai learn history:*)', 'Bash(seeyourai learn:*)',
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
    const dir = envOf('maintainer').BOT_DIR!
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

  test('a refresh adds the read-only allows and the find denies, and a removed rm stays out', async () => {
    agent()
    await ensure()
    const file = join(envOf('maintainer').BOT_DIR!, '.claude', 'settings.json')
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
      'Bash(seeyourai maintainer on:*)', 'Bash(seeyourai maintainer off:*)', 'Edit(//Applications/**)', 'Write(//System/**)', 'Edit(//Library/**)',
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
    expect(resolvePersonAgents(['maintainer'], bots)).toMatchObject({ ok: false })
    expect(resolvePersonAgents(['helperbot'], bots)).toMatchObject({ ok: true })
    const m = bots.find(b => b.name === 'maintainer')!
    const h = bots.find(b => b.name === 'helperbot')!
    expect(personAgentsNow({ agents: [{ id: m.id!, name: m.name }, { id: h.id!, name: h.name }] }, bots)).toEqual(['helperbot'])
  })

  test('never the lead; no mail', async () => {
    await expect(setLeadBot(bh, join(bh, 'bots'), 'maintainer')).rejects.toThrow(/never the lead/)
    await expect(mailSetup(join(bh, 'bots'), 'maintainer', harness)).rejects.toThrow(/no mail/)
  })

  test('chat: members and other computers are refused; the owner is not', async () => {
    const { call } = routes()
    const member = { access: 'full', via: 'session', scope: 'member', signIn: true, person: { id: 'per_demo', name: 'Alex', agents: ['maintainer'] } } satisfies RouteCtx
    const host = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
    expect((await call(member, 'POST', '/api/chat/maintainer/threads/main/send', { text: 'hi' })).status).toBe(403)
    expect((await call(host, 'POST', '/api/chat/maintainer/threads/main/send', { text: 'hi' })).status).toBe(403)
    expect((await call(host, 'GET', '/api/chat/maintainer/threads/main')).status).toBe(403)
    expect((await call(ctxFull, 'POST', '/api/chat/maintainer/threads/main/send', { text: 'hi' })).status).toBe(200)
    // an ordinary agent is unchanged for another computer
    expect((await call(host, 'GET', '/api/chat/helperbot/threads/main')).status).toBe(200)
  })

  test('chat: a Chat-only device may read the Maintainer but not write to it', async () => {
    const { call } = routes()
    const noTerminal = { access: 'full', via: 'session', scope: 'no-terminal', profile: 'locked', signIn: true } satisfies RouteCtx
    expect((await call(ctxChat, 'POST', '/api/chat/maintainer/threads/main/send', { text: 'restart' })).status).toBe(403)
    expect((await call(ctxChat, 'POST', '/api/chat/maintainer/threads/main/answer', { card: 'x', choice: 0 })).status).toBe(403)
    expect((await call(ctxChat, 'DELETE', '/api/chat/maintainer/threads/main')).status).toBe(403)
    expect((await call(ctxChat, 'GET', '/api/chat/maintainer/threads/main')).status).toBe(200)
    expect((await call(noTerminal, 'POST', '/api/chat/maintainer/threads/main/send', { text: 'hi' })).status).toBe(200)
    // an ordinary agent is still open to a Chat-only device
    expect((await call(ctxChat, 'POST', '/api/chat/helperbot/threads/main/send', { text: 'hi' })).status).toBe(200)
  })

  test('the app talk API refuses it, whatever the token lists', async () => {
    const t = await createAppToken(authDir(bh), 'demo-app', ['maintainer', 'helperbot'])
    if (!t.ok) throw new Error(t.error)
    const api = createAppApi({ seeyouraiHome: bh, hasSession: async () => false, voice: {} as never, botState: async () => ({ awake: true, busy: false, running: true, waking: false, state: 'awake' }) as never, log: () => {} })
    const get = (bot: string) => api(new Request(`http://127.0.0.1:4302/api/app/v1/bots/${bot}/messages`, { headers: { authorization: `Bearer ${t.token}`, host: '127.0.0.1:4302' } }), { peerIp: '127.0.0.1' })
    expect((await get('maintainer')).status).toBe(403)
    expect((await get('helperbot')).status).toBe(200)
  })

  test('/api/bots flags it', async () => {
    const { call } = routes()
    const r = await call(ctxFull, 'GET', '/api/bots?local=1')
    expect(r.body.bots.find((b: any) => b.bot === 'maintainer')?.maintainer).toBe(true)
    expect(r.body.bots.find((b: any) => b.bot === 'helperbot')?.maintainer).toBeUndefined()
  })
})

// ---- propose, then tap ------------------------------------------------------------------

const ctxOwner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxFull = { access: 'full', via: 'session', scope: 'full', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxChat = { access: 'full', via: 'session', scope: 'chat', profile: 'locked', signIn: true } satisfies RouteCtx
/** A program on this computer, the Maintainer included, with sign-in on. */
const ctxLocal = { access: 'full', via: 'loopback', signIn: true } satisfies RouteCtx

function routes() {
  const route = webRoute({ seeyouraiHome: bh, port: 45124, hasSession: async () => false, deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) }, botAdmin: { timeUp: () => new Promise(() => {}) } })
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
    call(ctx, 'POST', '/api/chat/maintainer/threads/main/answer', { card, choice })

  test('scopes', () => {
    expect(classifyRoute('POST', '/api/maintainer/propose')).toBe('full')
    expect(classifyRoute('GET', '/api/maintainer')).toBe('no-terminal')
  })

  test('a local program proposes; it cannot say yes; a Chat-only device cannot; a Full session can, once', async () => {
    const { call } = routes()
    const p = await ask(call)
    expect(p).toMatchObject({ status: 200, body: { ok: true, change: "Change this computer's default effort to high?" } })
    const card = (await readThread(bh, 'maintainer', 'main')).find(m => m.id === p.body.card)!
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
    const real = (await readThread(bh, 'maintainer', 'main')).find(m => m.id === p.body.card)!
    const thread = join(bh, 'channels', 'maintainer', 'web', 'threads', 'main.jsonl')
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
    const line = (await proposalCard(bh, 'maintainer', 'main', p.body.card))!
    let answered = false
    await expect(settleProposal(bh, 'maintainer', 'main', line, 0, async () => { answered = true }, Date.now() + PROPOSAL_TTL_MS + 60_000)).rejects.toThrow(/expired/)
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
    const { proposal, card } = await propose(bh, { bot: 'maintainer', thread: 'side', set: { dreaming: false }, why: '' })
    expect(card).toMatchObject({ id: proposal.card, maintainerProposal: proposal.id })
    expect((await proposalCard(bh, 'maintainer', 'side', proposal.card))?.maintainerProposal).toBe(proposal.id)
  })
})

// ---- hardening: auto permission mode, the role, remote control, other computers -------------

describe('the Maintainer keeps its own permission mode', () => {
  const hostCtx = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
  beforeEach(async () => {
    agent()
    await ensure()
  })

  test('made with --permission-mode auto and no remote control', () => {
    const env = envOf('maintainer')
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

  test('the permission-mode route refuses auto and bypass for it, not for another agent', async () => {
    const { call } = routes()
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/permission-mode', { mode: 'auto' })).status).toBe(403)
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/permission-mode', { mode: 'bypass' })).status).toBe(403)
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode auto')
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/permission-mode', { mode: 'auto' })).status).toBe(200)
  })

  test('the config route refuses bypass and acceptEdits, and accepts auto and default', async () => {
    const { call } = routes()
    const cmd = envOf('maintainer').BOT_CMD!
    for (const value of ['claude --permission-mode bypassPermissions', 'claude --permission-mode acceptEdits', 'claude --dangerously-skip-permissions', 'claude --permission-mode=bypassPermissions']) {
      expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/config', { key: 'BOT_CMD', value })).status).toBe(403)
    }
    expect(envOf('maintainer').BOT_CMD).toBe(cmd)
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/config', { key: 'BOT_CMD', value: cmd })).status).toBe(200)
    const asDefault = cmd.replace('--permission-mode auto', '--permission-mode default')
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/config', { key: 'BOT_CMD', value: asDefault })).status).toBe(200)
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode default')
  })

  test('BOT_ROLE can be set, changed or removed by no config route, for any agent', async () => {
    const { call } = routes()
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/config', { key: 'BOT_ROLE', value: 'maintainer' })).status).toBe(403)
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/config', { key: 'BOT_ROLE', value: 'other' })).status).toBe(403)
    expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/config', { key: 'BOT_ROLE', unset: true })).status).toBe(403)
    expect(envOf('maintainer').BOT_ROLE).toBe('maintainer')
    expect(envOf('helperbot').BOT_ROLE).toBeUndefined()
    // the lower-level writers refuse too
    await expect(configSet(join(bh, 'bots'), 'helperbot', 'BOT_ROLE', 'maintainer')).rejects.toThrow(/role/)
    await expect(configUnset(join(bh, 'bots'), 'maintainer', 'BOT_ROLE')).rejects.toThrow(/role/)
    const cmd = envOf('maintainer').BOT_CMD!
    await configSet(join(bh, 'bots'), 'maintainer', 'BOT_CMD', cmd)
    await expect(configSet(join(bh, 'bots'), 'maintainer', 'BOT_CMD', 'claude --permission-mode bypassPermissions')).rejects.toThrow(/auto permission mode/)
    await expect(configSet(join(bh, 'bots'), 'maintainer', 'BOT_CMD', 'claude --permission-mode acceptEdits')).rejects.toThrow(/auto permission mode/)
    expect(envOf('maintainer').BOT_CMD).toBe(cmd)
  })

  test('the deny list keeps it out of Claude Code settings', () => {
    const deny = maintainerDeny(bh, home)
    expect(deny).toContain('Edit(~/.claude/**)')
    expect(deny).toContain('Write(~/.claude/**)')
    expect(deny).toContain('Edit(.claude/**)')
  })

  test("another computer cannot read its activity or board", async () => {
    const { call } = routes()
    for (const path of ['/api/bot/maintainer/activity', '/api/bot/maintainer/board', '/api/bot/maintainer/board/feed']) {
      expect((await call(hostCtx, 'GET', path)).status).toBe(403)
      expect((await call(ctxFull, 'GET', path)).status).toBe(200)
    }
    expect((await call(hostCtx, 'GET', '/api/bot/helperbot/board')).status).toBe(200)
  })
})

describe('the Maintainer cannot be moved off its pinned launch', () => {
  const hostCtx = { access: 'host', via: 'host', signIn: true, host: { name: 'demo-linux', aliases: [], chat: true } } as RouteCtx
  beforeEach(async () => {
    agent()
    await ensure()
  })
  const bots = () => join(bh, 'bots')

  test('a harness switch is refused by the route and by the function; the file is unchanged', async () => {
    const before = readFileSync(join(bots(), 'maintainer.env'), 'utf8')
    const { call } = routes()
    for (const harness of ['codex', 'antigravity', 'grok', 'claude-code', 'ollama']) {
      expect((await call(ctxOwner, 'POST', '/api/bot/maintainer/harness', { harness })).status).toBe(403)
    }
    const { switchHarness } = await import('../src/commands/bot-harness.ts')
    const p = { envPath: join(bots(), 'maintainer.env'), bot: 'maintainer', seeyouraiHome: bh, harnessDir: harness }
    await expect(switchHarness(p, { harness: 'codex' }, { which: () => '/usr/bin/codex' } as any)).rejects.toThrow(/cannot be changed/)
    const { saveProvider } = await import('../src/commands/bot-provider.ts')
    expect(() => saveProvider(p, { provider: 'ollama', model: 'm', rev: 'x' } as any)).toThrow(/cannot be changed/)
    expect(readFileSync(join(bots(), 'maintainer.env'), 'utf8')).toBe(before)
    expect((await call(ctxOwner, 'GET', '/api/bot/helperbot/harness')).status).toBe(200)
  })

  test('BOT_HARNESS and BOT_PROVIDER writes are refused, set or unset', async () => {
    for (const key of ['BOT_HARNESS', 'BOT_PROVIDER']) {
      await expect(configSet(bots(), 'maintainer', key, 'codex')).rejects.toThrow(/cannot be changed/)
      await expect(configUnset(bots(), 'maintainer', key)).rejects.toThrow(/cannot be changed/)
    }
    await configSet(bots(), 'helperbot', 'BOT_HARNESS', 'codex') // another agent is untouched
  })

  test('BOT_CMD must be the pinned launch: no --settings, --allowedTools, unset, or a changed mode', async () => {
    const cmd = envOf('maintainer').BOT_CMD!
    for (const value of [`${cmd} --settings /x.json`, `${cmd} --allowedTools Bash`, `${cmd} --allowed-tools=Bash`, 'claude', 'claude --permission-mode acceptEdits', 'claude --permission-mode plan']) {
      await expect(configSet(bots(), 'maintainer', 'BOT_CMD', value)).rejects.toThrow()
    }
    await expect(configUnset(bots(), 'maintainer', 'BOT_CMD')).rejects.toThrow(/cannot be removed/)
    expect(envOf('maintainer').BOT_CMD).toBe(cmd)
    await configSet(bots(), 'maintainer', 'BOT_CMD', cmd) // the pinned value itself is fine
  })

  test('resetting permission mode to the computer default is refused for it', async () => {
    const { call } = routes()
    const cmd = envOf('maintainer').BOT_CMD
    const r = await call(ctxOwner, 'POST', '/api/bot/maintainer/use-default', { field: 'permissionMode' })
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).toMatch(/permission/)
    expect(envOf('maintainer').BOT_CMD).toBe(cmd)
  })

  test('another computer cannot read its calendar, runs or activity, nor see it in the fleet or board lists', async () => {
    const { call } = routes()
    for (const path of ['/api/activity?bot=maintainer', '/api/calendar?bot=maintainer', '/api/schedules/runs?bot=maintainer']) {
      expect((await call(hostCtx, 'GET', path)).status).toBe(403)
    }
    expect((await call(hostCtx, 'GET', '/api/activity?bot=helperbot')).status).toBe(200)
    const fleet = await call(hostCtx, 'GET', '/api/fleet?local=1')
    expect(fleet.body.bots.map((b: any) => b.bot)).toEqual(['helperbot'])
    const own = await call(ctxFull, 'GET', '/api/fleet?local=1')
    expect(own.body.bots.map((b: any) => b.bot)).toContain('maintainer')
    const work = await call(hostCtx, 'GET', '/api/board/work?local=1')
    expect(work.body.bots.map((b: any) => b.bot)).toEqual(['helperbot'])
  })

  test('another computer does not get its links or its avatar still; the owner does not lose them', async () => {
    const { call } = routes()
    const links = await call(hostCtx, 'GET', '/api/links?local=1')
    expect(links.status).toBe(200)
    expect(links.body.bots.map((b: any) => b.bot ?? b.name)).not.toContain('maintainer')
    expect((await call(hostCtx, 'GET', '/api/links?bot=maintainer')).status).toBe(403)
    const own = await call(ctxFull, 'GET', '/api/links?local=1')
    expect(own.body.bots.map((b: any) => b.bot ?? b.name)).toContain('maintainer')
    expect((await call(hostCtx, 'GET', '/api/bot/maintainer/avatar-still')).status).toBe(403)
    expect((await call(hostCtx, 'GET', '/api/bot/helperbot/avatar-still')).status).not.toBe(403)
  })

  test('no Telegram for it: enable, built-in, allow and policy are refused; helperbot is not', async () => {
    const { call } = routes()
    for (const body of [{ action: 'enable' }, { action: 'builtin' }, { action: 'allow', id: '123456789' }, { action: 'policy', policy: 'allowlist' }]) {
      const r = await call(ctxOwner, 'POST', '/api/bot/maintainer/telegram', body)
      expect(r.status).toBe(403)
    }
    expect(envOf('maintainer').BOT_CMD).not.toContain('telegram')
    expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/telegram', { action: 'enable' })).status).not.toBe(403)
  })

  test('the CLI prints one plain line and exits non-zero', () => {
    const run = (...a: string[]) => Bun.spawnSync(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'agent', 'config', 'maintainer', ...a], { env: { ...process.env, SEEYOURAI_HOME: bh }, stderr: 'pipe', stdout: 'pipe' })
    for (const a of [['set', 'BOT_HARNESS=codex'], ['unset', 'BOT_CMD'], ['set', 'BOT_CMD=claude --permission-mode bypassPermissions'], ['set', 'BOT_CMD=claude --permission-mode acceptEdits']]) {
      const r = run(...a)
      expect(r.exitCode).not.toBe(0)
      const err = r.stderr.toString()
      expect(err).toMatch(/Maintainer|launch command|default permission/)
      expect(err).not.toMatch(/\n\s+at /)
    }
  })
})

describe('model and effort changes keep the pin', () => {
  beforeEach(async () => { agent(); await ensure() })
  test('--model and --effort set through config are accepted and the pin stays', async () => {
    const bots = join(bh, 'bots')
    const pinned = envOf('maintainer').BOT_CMD!
    await configSet(bots, 'maintainer', 'BOT_CMD', withFlagValue(pinned, '--model', 'opus'))
    await configSet(bots, 'maintainer', 'BOT_CMD', withFlagValue(envOf('maintainer').BOT_CMD!, '--effort', 'high'))
    const cmd = envOf('maintainer').BOT_CMD!
    expect(cmd).toContain('--model opus')
    expect(cmd).toContain('--effort high')
    expect(cmd).toContain('--permission-mode auto')
    expect(cmd).toContain('server:web')
  })
  test('the fleet change applies model and effort to it', async () => {
    const bots = join(bh, 'bots')
    const f = { seeyouraiHome: bh, botsDir: bots, restart: async () => 'restarted' } as any
    const r = { id: 'r-1', action: 'set-model', value: 'opus', bots: ['maintainer'], status: 'pending', createdAt: new Date().toISOString() } as any
    const done = await applyChange(r, 'owner', f)
    expect(done.results?.[0]?.skipped).toBeFalsy()
    const r2 = await applyChange({ ...r, id: 'r-2', action: 'set-effort', value: 'high' }, 'owner', f)
    expect(r2.results?.[0]?.skipped).toBeFalsy()
    const cmd = envOf('maintainer').BOT_CMD!
    expect(cmd).toMatch(/--model opus/); expect(cmd).toMatch(/--effort high/); expect(cmd).toContain('--permission-mode auto')
  })
  test('anything that loosens or adds a channel is still refused', () => {
    const cmd = envOf('maintainer').BOT_CMD!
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

describe('an existing Maintainer is moved to auto on repair', () => {
  beforeEach(async () => { agent(); await ensure() })
  const envPath = () => join(bh, 'bots', 'maintainer.env')
  const put = (cmd: string) => {
    const text = readFileSync(envPath(), 'utf8')
    const current = envOf('maintainer').BOT_CMD!
    writeFileSync(envPath(), text.replace(current, cmd))
  }

  test('default, bypass and acceptEdits become auto; a command the check refuses is left', () => {
    const made = envOf('maintainer').BOT_CMD!
    expect(made).toContain('--permission-mode auto')
    const older = made.replace('--permission-mode auto', '--permission-mode default --model opus')
    put(older)
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode default')
    expect(repairMaintainerLaunch(bh)).toMatch(/--permission-mode auto/)
    const cmd = envOf('maintainer').BOT_CMD!
    expect(cmd).toContain('--permission-mode auto')
    expect(cmd).not.toContain('default')
    expect(cmd).toContain('--model opus')
    expect(cmd).toContain('server:web')
    expect(repairMaintainerLaunch(bh)).toBeNull()
    for (const mode of ['acceptEdits', 'bypassPermissions']) {
      put(cmd.replace('--permission-mode auto', `--permission-mode ${mode}`))
      expect(repairMaintainerLaunch(bh)).toMatch(/auto/)
      expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode auto')
      expect(envOf('maintainer').BOT_CMD).not.toContain(mode)
    }
    put(cmd.replace('--permission-mode auto', '--permission-mode default --settings /x.json'))
    expect(repairMaintainerLaunch(bh)).toBeNull()
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode default')
    expect(envOf('maintainer').BOT_CMD).toContain('--settings')
    expect(repairMaintainerLaunchFile(join(bh, 'bots', 'helperbot.env'))).toBeNull()
  })

  test('a model without auto mode gets default, and the repair follows a model change both ways', () => {
    expect(maintainerLaunchCmd('claude --model haiku')).toBe('claude --permission-mode default --model haiku')
    expect(maintainerLaunchCmd('claude --model opus --dangerously-skip-permissions')).toBe('claude --permission-mode auto --model opus')
    const cmd = envOf('maintainer').BOT_CMD!
    put(`${cmd} --model haiku`)
    expect(repairMaintainerLaunch(bh)).toMatch(/default/)
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode default')
    expect(envOf('maintainer').BOT_CMD).toContain('--model haiku')
    expect(repairMaintainerLaunch(bh)).toBeNull()
    put(envOf('maintainer').BOT_CMD!.replace('--model haiku', '--model opus'))
    expect(repairMaintainerLaunch(bh)).toMatch(/auto/)
    expect(envOf('maintainer').BOT_CMD).toContain('--permission-mode auto')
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

describe('the canvas tap follows the Maintainer door', () => {
  beforeEach(async () => { agent(); await ensure() })
  const ctxMember = { access: 'full', via: 'session', scope: 'member', profile: 'locked', signIn: true } satisfies RouteCtx
  const ctxHost = { access: 'full', via: 'host', scope: 'owner', profile: 'locked', signIn: true } satisfies RouteCtx
  test('Chat-only, member and host are refused; other agents are not', async () => {
    const { call } = routes()
    const path = (b: string) => `/api/bot/${b}/canvas/action`
    for (const ctx of [ctxChat, ctxMember, ctxHost]) expect((await call(ctx, 'POST', path('maintainer'), {})).status).toBe(403)
    expect((await call(ctxChat, 'POST', path('helperbot'), {})).status).not.toBe(403)
    expect((await call(ctxOwner, 'POST', path('maintainer'), {})).status).not.toBe(403)
  })
})
