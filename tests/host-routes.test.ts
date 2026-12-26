// EVERY ROUTE AND THE STEWARD (docs/STEWARD.md, "Only you talk to it"). The routes are a chain of `if`s, so there is no table to
// walk: the paths are read from the source instead (fixtures/route-paths.ts), and each one has to be in exactly one group below. A new
// route fails here until somebody says how it treats the Steward for a caller the Steward never answers.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { boardsRootOf, setBoardsRoot } from '../src/board/spaces.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { hostDoor } from '../src/host/index.ts'
import { mailAt } from '../src/mail/index.ts'
import { RestartQueue, useSharedRestartQueue } from '../src/session/control.ts'
import { markCodeUpdated } from '../src/update/state.ts'
import { startChannelServer } from './channel-server.ts'
import { pathsIn, pathsOf, routePaths } from './fixtures/route-paths.ts'
import { MODES, setup } from './fixtures/steward-home.ts'

const ID = `bot_${'caretaker'.padEnd(32, '0')}`
const NAMES = ['caretaker', 'keeper']
const JOB = 'j-0123abcdef'

/** Lists of agents. Asked for real: this computer sees the Steward in each, another computer does not. */
const LISTS = [
  '/api/activity', '/api/board/work', '/api/boards', '/api/bot-groups', '/api/bot-states', '/api/bots', '/api/brain-folder', '/api/buzz', '/api/calendar', '/api/chat/search', '/api/computer/insights',
  '/api/exposure', '/api/fleet', '/api/fleet/requests', '/api/gap-notice', '/api/identity', '/api/instances', '/api/jobs', '/api/jobs/overview', '/api/jobs/usage', '/api/links', '/api/mail', '/api/mailgraph',
  '/api/notify/feed', '/api/notify/settings', '/api/schedules', '/api/schedules/checks-waiting', '/api/schedules/runs', '/api/setup', '/api/terminal/sessions',
]
/** Built from the same roster (rosterFor), and empty in this made-up home: asked for real too, but only that it is not in the answer. */
const FROM_ROSTER = ['/api/board/feed', '/api/board/usage', '/api/board/waiting', '/api/capacity', '/api/plan-meter', '/api/telemetry', '/api/usage', '/api/usage/window']
/** These say which agent in `?bot=`, or as `bot` or `agent` in the body: the door reads it. */
const NAME_AN_AGENT = [
  '/api/bot-asset', '/api/bot-file', '/api/bot-files', '/api/bot-inventory', '/api/bot-skill-sources', '/api/bot-why-sources', '/api/brain-changes', '/api/brain-changes/*',
  ...['accept', 'decline', 'drop', 'flag', 'generalize', 'generalize-result', 'generalize-revise', 'keep', 'promote', 'replace', 'restore', 'undo', 'withdraw'].map(v => `/api/brain-changes/*/${v}`), '/api/brain-changes/learn',
  '/api/jobs/package', '/api/jobs/placement', '/api/jobs/run-now', '/api/jobs/terms', '/api/queue/work', '/api/schedules/change', '/api/schedules/check-approval',
  '/api/schedules/detail', '/api/schedules/payload', '/api/schedules/source', '/api/voice/speed', '/api/voice/transcribe',
]
/** Its own tests are below, or in host-other-computers.test.ts (/mcp, /api/exposure/review). */
const TESTED = [
  '/mcp', '/api/inbox', '/api/mailgraph/send', '/api/queue', '/api/bots/restart-stale-when-idle', '/api/exposure/review', '/api/boards/*/board',
  '/api/jobs/*', '/api/jobs/*/answer', '/api/jobs/*/cancel', '/api/jobs/*/events', '/api/jobs/*/fetch', '/api/jobs/*/files/*', '/api/jobs/*/say', '/api/jobs/*/terminal', '/api/jobs/*/stop-command',
  '/api/jobs/*/take-over', '/api/jobs/*/take-over-say', '/api/jobs/*/take-over-stop', '/api/jobs/*/hand-back', '/api/jobs/*/run-next',
]
/** Harmless, and why. */
const HARMLESS: Record<string, string[]> = {
  'it does something only for the owner, signed in, or a program on this computer': [
    '/api/reports', '/api/reports/*/*', '/api/jobs/landing',
    '/api/instances/*', ...['continue', 'end', 'interrupt', 'rename', 'restart', 'say', 'terminal', 'wake'].map(v => `/api/instances/*/${v}`),
    '/api/people', '/api/people/*', '/api/people/*/remove', '/api/fleet/requests/fr-*', '/api/own-responsibility', '/api/keep-tailscale', '/api/daemon-service', '/api/harness/update', '/api/background/fix',
    '/api/push/*', '/api/push/key', '/api/push/subscribe', '/api/push/unsubscribe', '/api/notify/read',
    // The owner alone, and the Steward only for whoever it answers (tests/brain-view.test.ts).
    '/api/brain-view/*',
  ],
  'devices and sign-in: no agent in them': [
    '/api/access', '/api/access/*', '/api/access/hosts', '/api/access/hosts/*', ...['https-only', 'logout-all', 'pin', 'profile', 'recovery-code', 'remote-signin', 'require-signin', 'terminal'].map(v => `/api/access/${v}`),
    '/api/devices', '/api/devices/*', '/api/devices/key/*', '/api/devices/requests/*',
    ...['app-version', 'approve', 'capability', 'deny', 'grant-owner', 'names', 'remove-local-passkey', 'rename', 'request', 'revoke', 'revoke-owners', 'scope', 'status', 'short-signin/add', 'short-signin/init', 'short-signin/remove'].map(v => `/api/devices/${v}`),
    '/api/me',
  ],
  'workers and jobs in general: computers, hosts and repos, no agent of this one': [
    '/api/jobs/allowed-hosts', '/api/jobs/credit', '/api/jobs/trusted-computers', '/api/jobs/trusted-repos', '/api/local-jobs', '/api/queue/*', '/api/queue/stop',
    '/api/worker-service', '/api/worker-service/*', '/api/worker-service/join', '/api/worker-service/start', '/api/worker-service/stop', '/api/workers', '/api/workers/*', '/api/workers/*/commands/*',
    ...['agent', 'approve', 'auto-route', 'busy', 'cancel-invite', 'claude-account', 'claude-accounts', 'claude-login', 'keep-tailscale', 'decline', 'info', 'inspect', 'restart', 'resume', 'revoke', 'slots', 'slots-ask', 'update'].map(v => `/api/workers/*/${v}`), ...['routine', 'settings', 'repo', 'cleared', 'remove'].map(v => `/api/workers/cloud.*/${v}`), '/api/workers/auto-update', '/api/workers/candidates', '/api/workers/cloud-sign-ins', '/api/workers/slots-asked/s-*/undo', '/api/workers/invite',
  ],
  'a worker\'s own routes, which need its token': [
    '/api/worker/*', '/api/worker/commands/*', '/api/worker/commands/*/finish', ...['bundle', 'events', 'file', 'finish', 'inbox', 'pack', 'package', 'start', 'terminal', 'tool'].map(v => `/api/worker/jobs/*/${v}`),
  ],
  'about this computer or the whole install, not about one agent': [
    '/api/about-you', '/api/ai-setup', '/api/android/apk', '/api/android/latest', '/api/applog', '/api/avatar/eyebot-stills.webp', '/api/avatar/eyebot.vrm', '/api/background', '/api/capacity/plan', '/api/channels-check', '/api/computer-names',
    '/api/computer/insights/refresh', '/api/gap-notice/dismiss', '/api/harness/releases', '/api/model-tiers', '/api/new-bot', '/api/new-bot/models', '/api/new-bot/plan', '/api/runtime/old-builds', '/api/schedules/preview',
    ...['login', 'login/cancel', 'login/clear', 'login/code', 'model', 'ollama', 'pull', 'pull/cancel', 'pull/clear'].map(v => `/api/setup/${v}`),
    '/api/speech', '/api/speech/cancel', '/api/speech/setup', '/api/voice', '/api/voice/*', '/api/voice/speak', '/api/peers', '/api/peers/forget', '/api/peers/hide', '/api/peers/unhide', '/api/peers/watch',
  ],
  'this computer\'s Claude accounts: names and plan use, never an email; every change, and what runs on one, is for the owner\'s signed-in session only': [
    '/api/claude-accounts', '/api/claude-accounts/change', ...['first', 'a-*'].flatMap(id => ['use', 'remove', 'login', 'login/code', 'login/cancel', 'login/clear'].map(v => `/api/claude-accounts/${id}/${v}`)),
  ],
  'the owner\'s API keys: names, sums and computers, never a key or an agent; reading too is for the owner\'s signed-in session only (tests/api-keys.test.ts)': ['/api/api-keys'],
  'the health checks: a fault on an agent names that agent, and nothing more': ['/api/machine'],
  'a default for every agent, the model and effort of the Steward too: never what it may do': ['/api/install-defaults'],
  'a terminal of its own, and may this caller open one (docs/STEWARD.md says what that means)': ['/api/terminal', '/api/terminal-access', '/api/terminal/spawn'],
  'a terminal on another computer: the owner\'s signed-in session opens it, and it names a computer, never an agent (workers/terminal-door.ts); ending one only stops it': [
    '/api/workers/*/terminal', '/api/workers/*/terminal/end', '/ws/worker-terminal/*', '/api/worker-service/terminal-end',
  ],
  'only a start of other paths': ['/api/*'],
  'another program\'s: Ollama, the portal, and the app API on its own port (which refuses the Steward)': ['/api/show', '/api/tags', '/api/v2/checkin', '/api/v2/leave', '/api/v2/pair', '/api/app/v1'],
}
const GROUPS = [LISTS, FROM_ROSTER, NAME_AN_AGENT, TESTED, ...Object.values(HARMLESS)]

const far = { access: 'full', via: 'perimeter', signIn: false } satisfies RouteCtx
const door = async (home: string, method: string, path: string, body?: unknown): Promise<number | 'open'> => {
  const url = new URL(`http://100.64.0.1:4300${path}`)
  return (await hostDoor(new Request(url.href, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), url, far, home))?.status ?? 'open'
}

/** The made-up home with something of the Steward's in every kind of list. */
async function full() {
  const instance = (agent: string, id: string) => ({ id, agent, task: 'tidy up', state: 'ended', created: 1, address: `${agent}+${id}`, thread: id })
  const job = (agent: string, id: string) => ({ id, agent, worker: 'local', prompt: 'x', status: 'done', createdAt: Date.now(), endedAt: Date.now(), timeoutSec: 60, costUsd: 1, files: [] })
  const jobs = [job('caretaker', JOB), job('helperbot', 'j-fedcba9876')]
  const t = await setup('off', { web: {
    harnessDir: '/tmp/demo-harness', hasSession: async () => true, findComputers: async () => [], remotePeers: async () => [],
    botAdmin: { sessionCreated: async () => '2020-01-01T00:00:00.000Z' },
    setup: { login: { state: () => ({ state: 'idle' }), status: async () => ({ loggedIn: false }), keychainNote: () => undefined }, machine: { only: ['bun'] } },
    jobs: { list: async () => jobs, get: async (id: string) => jobs.find(j => j.id === id) ?? null, whole: async (some: unknown[]) => some, events: async (id: string) => ({ job: jobs.find(j => j.id === id), events: [], next: 0 }) },
    workQueue: { status: async () => ({ run: { options: { bot: 'caretaker' } }, words: 'Working', open: 1, committedUsd: 2, plan: 3 }) },
    instances: { list: async () => [instance('caretaker', 'i-0123abcd'), instance('helperbot', 'i-89abcdef')], version: () => 'v1', get: async () => null },
  } })
  const h = t.home
  for (const a of ['caretaker', 'helperbot']) writeFileSync(join(h, 'agents', `${a}-folder`, 'schedules', 'morning.md'), '---\ncron: "0 9 * * *"\nwhen: "true"\n---\nSay hello\n')
  writeFileSync(join(h, 'bot-groups.json'), JSON.stringify({ groups: [{ id: 'home', name: 'Home', collapsed: false, bots: [ID, 'helperbot'] }] }))
  mkdirSync(join(h, '.watchdog'), { recursive: true })
  const now = Date.now()
  const missed = (agent: string) => ({ agent, name: 'morning', count: 1, first: now - 3_600_000 })
  writeFileSync(join(h, '.watchdog', 'gaps.json'), JSON.stringify({ gaps: [{ id: 1, from: now - 7_200_000, to: now - 60_000, cause: 'off', skipped: [missed('caretaker'), missed('helperbot')], skippedRuns: 2, skippedNames: 2, late: 0, missed: 2 }], dismissed: null }))
  // Letters from before the Steward's mail was refused.
  for (const to of ['caretaker', 'helperbot']) {
    mkdirSync(join(h, 'mail', to, 'inbox'), { recursive: true })
    writeFileSync(join(h, 'mail', to, 'inbox', `${now}-${to}.json`), JSON.stringify({ from: 'claude_dispatch', to, text: 'a note', body: 'a note', id: to, ts: new Date(now).toISOString(), hops: 1, conversation_id: to }))
  }
  // A line in each one's chat, for the search over all chats.
  for (const a of ['caretaker', 'helperbot']) {
    mkdirSync(join(h, 'channels', a, 'web', 'threads'), { recursive: true })
    writeFileSync(join(h, 'channels', a, 'web', 'threads', 'voice.jsonl'), `${JSON.stringify({ id: `m-${a}`, direction: 'out', text: `lantern, said ${a}`, ts: new Date(now).toISOString() })}\n`)
  }
  mkdirSync(join(h, 'fleet-requests'))
  writeFileSync(join(h, 'fleet-requests', 'fr-1.json'), JSON.stringify({ id: 'fr-1', createdAt: new Date().toISOString(), askedBy: 'helperbot', action: 'restart', bots: ['caretaker', 'helperbot'], status: 'pending' }))
  return t
}

describe('every route in the source is accounted for', () => {
  const found = routePaths()

  test('each path is closed by the door, or in one group above; and no group names a path that is gone', async () => {
    const { home } = await setup('off')
    const open: string[] = []
    for (const [p, files] of found) {
      const listed = GROUPS.filter(g => g.includes(p)).length
      // The Steward's own routes, and the ones that name an agent in the path: the door has to refuse the Steward there.
      const closed = await door(home, 'GET', p.replace('*', 'caretaker')) === 403
      if (listed !== (closed && !p.startsWith('/api/exposure') ? 0 : 1)) open.push(`${p} (${files.join(', ')}): in ${listed} groups${closed ? ', and the door closes it' : ''}`)
    }
    expect(open).toEqual([])
    expect(GROUPS.flat().filter(p => !found.has(p))).toEqual([])
  })

  test('the reading sees strings, patterns and choices, so a new route cannot be missed by how it is written', () => {
    expect(pathsIn('x.ts', "if (url.pathname === '/api/new-list') {}")).toEqual(['/api/new-list'])
    expect(pathsIn('x.ts', 'const RE = /^\\/api\\/thing\\/([A-Za-z0-9._-]+)(?:\\/(go|stop))?$/')).toEqual(['/api/thing/*', '/api/thing/*/go', '/api/thing/*/stop'])
    expect(pathsIn('x.ts', "p.startsWith('/api/thing/')")).toEqual(['/api/thing/*'])
    expect(pathsIn('x.ts', 'new RegExp(`^/api/thing/${NAME}/go$`)')).toEqual(['/api/thing/*/go'])
    expect(pathsIn('x.ts', '// /api/only-words')).toEqual([])
    expect(pathsOf('^\\/ws\\/thing\\/[^/]+$')).toEqual(['/ws/thing/*'])
    expect(found.size).toBeGreaterThan(200)
  })

  test('a route that names an agent is refused by the door, however it is named', async () => {
    const { home } = await setup('off')
    for (const p of NAME_AN_AGENT) for (const n of NAMES) for (const q of ['bot', 'agent']) expect([p, await door(home, 'GET', `${p}?${q}=${n}`)]).toEqual([p, 403])
    for (const body of [{ bot: 'keeper' }, { agent: ['caretaker'] }, { bot: [['caretaker']] }, { bots: ['helperbot', ID] }, { agents: ['caretaker'] }]) expect([body, await door(home, 'POST', '/api/anything', body)]).toEqual([body, 403])
    for (const body of [{ bot: 'helperbot' }, { bot: ['helperbot'] }, { bot: null, agent: 7 }, { bot: { toString: 1 } }, { text: 'caretaker' }]) expect([body, await door(home, 'POST', '/api/anything', body)]).toEqual([body, 'open'])
  })
})

describe('the lists, asked for real', () => {
  let t: Awaited<ReturnType<typeof setup>>
  beforeAll(async () => { t = await full(); setBoardsRoot(boardsRootOf(t.home)) })
  afterAll(() => setBoardsRoot(null))
  const query: Record<string, string> = { '/api/bot-states': 'bots=caretaker,helperbot', '/api/notify/feed': 'since=2020-01-01T00:00:00Z', '/api/exposure': 'names=1', '/api/chat/search': 'q=lantern' }
  const names = (text: string) => ['caretaker', 'keeper', ID].some(n => text.includes(n))
  const list = (who: Parameters<typeof t.ask>[0], p: string) => t.ask(who, 'GET', `${p}?local=1${query[p] ? `&${query[p]}` : ''}`)

  for (const p of LISTS) test(p, async () => {
    // The sizes are measured in the background after the first ask.
    if (p === '/api/computer/insights') for (let i = 0; i < 200 && !names((await list('here', p)).text); i++) await Bun.sleep(10)
    for (const who of ['here', 'owner-phone'] as const) {
      const r = await list(who, p)
      expect([who, r.status, names(r.text)]).toEqual([who, 200, true])
    }
    const r = await list('plain', p)
    expect([r.status, names(r.text), r.text.includes('helperbot')]).toEqual([200, false, true])
  }, 20_000)

  for (const p of FROM_ROSTER) test(`${p} (nothing to show here)`, async () => {
    const r = await list('plain', p)
    expect([r.status, names(r.text)]).toEqual([200, false])
  }, 20_000)

  test('another computer\'s roster calls get the list without it, never an error', async () => {
    for (const p of ['/api/identity', '/api/fleet', '/api/links', '/api/board/work', '/api/computer/insights']) {
      const r = await list('computer', p)
      expect([p, r.status, names(r.text)]).toEqual([p, 200, false])
    }
  })

  test('its old letters and a run of its queue are not shown either', async () => {
    for (const p of ['/api/inbox', '/api/queue']) expect([p, names((await t.ask('here', 'GET', p)).text), names((await t.ask('plain', 'GET', p)).text)]).toEqual([p, true, false])
  })

  test('a job of the Steward\'s is not found by its id, to read or to steer', async () => {
    expect((await t.ask('here', 'GET', `/api/jobs/${JOB}`)).status).toBe(200)
    for (const [m, p] of [['GET', ''], ['GET', '/events'], ['POST', '/cancel'], ['POST', '/say'], ['POST', '/answer'], ['GET', '/files/x'], ['GET', '/terminal'], ['POST', '/stop-command'], ['POST', '/take-over'], ['POST', '/take-over-say'], ['POST', '/take-over-stop'], ['POST', '/hand-back'], ['POST', '/run-next']] as const) {
      expect([p, (await t.ask('plain', m, `/api/jobs/${JOB}${p}`, m === 'POST' ? { text: 'hi' } : undefined)).status]).toEqual([p, 404])
    }
    expect((await t.ask('plain', 'GET', '/api/jobs/j-fedcba9876')).status).toBe(200)
  })

  test('saving the groups from another device keeps the Steward where the owner put it', async () => {
    const r = await t.ask('plain', 'PUT', '/api/bot-groups', { groups: [{ id: 'home', name: 'House', collapsed: false, bots: ['helperbot'] }] })
    expect([r.status, names(r.text)]).toEqual([200, false])
    const now = JSON.parse((await t.ask('here', 'GET', '/api/bot-groups')).text)
    expect(now.groups).toMatchObject([{ name: 'House', bots: ['helperbot', ID] }])
  })

  test('a board only the Steward works on is not there for another computer', async () => {
    expect((await t.ask('here', 'POST', '/api/boards', { action: 'new', name: 'keeping' })).status).toBe(200)
    expect((await t.ask('here', 'POST', '/api/boards', { action: 'use', bot: 'caretaker', space: 'keeping' })).status).toBe(200)
    expect((await t.ask('here', 'GET', '/api/boards/keeping/board')).status).toBe(200)
    expect((await t.ask('plain', 'GET', '/api/boards/keeping/board')).status).toBe(404)
  })
})

test('"restart every agent on old code" leaves the Steward out for another device', async () => {
  // The one queue of this process, with a restart that does nothing.
  useSharedRestartQueue(() => new RestartQueue({ now: Date.now, paneOf: async () => null, restart: async () => {} }))
  const t = await full()
  await markCodeUpdated(t.home, Date.now())
  const queued = async (who: 'plain' | 'here') => JSON.parse((await t.ask(who, 'POST', '/api/bots/restart-stale-when-idle', {})).text).queued
  expect(await queued('plain')).toEqual(['helperbot'])
  expect(await queued('here')).toEqual(['caretaker', 'helperbot'])
})

describe('the Steward has no mail, for anyone', () => {
  const inbox = (home: string, name: string) => { try { return readdirSync(join(home, 'mail', name, 'inbox')) } catch { return [] } }

  for (const mode of MODES) test(`sign-in ${mode}: from the dashboard, from another computer and from this one`, async () => {
    const t = await setup(mode)
    for (const to of ['caretaker', 'keeper', 'CARETAKER', ID, 'caretaker+i-0123abcd']) {
      for (const [who, path, body] of [
        ['here', '/api/mailgraph/send', { to, body: 'restart' }], ['owner-phone', '/api/mailgraph/send', { to, body: 'restart' }],
        ['here', '/api/mail', { from: 'helperbot', to, body: 'restart' }], ['computer', '/api/mail', { from: 'helperbot', to, body: 'restart' }],
      ] as const) {
        // Mail to a copy comes from this computer only, whoever's copy it is.
        if (who === 'owner-phone' && to.includes('+')) continue
        const r = await t.ask(who, 'POST', path, body)
        expect([to, who, path, r.status, r.text.includes('which has no mail')]).toEqual([to, who, path, 400, true])
      }
    }
    for (const n of ['caretaker', 'CARETAKER', 'keeper', ID, 'caretaker+i-0123abcd']) expect(inbox(t.home, n)).toEqual([])
    expect((await t.ask('here', 'POST', '/api/mailgraph/send', { to: 'helperbot', body: 'hi' })).status).toBe(200)
    expect(inbox(t.home, 'helperbot')).toHaveLength(1)
    await expect(mailAt(t.home).tellAgent('caretaker', 'hi', { from: 'dashboard', subject: '' })).rejects.toThrow('which has no mail')
  })

  test('`seeyourai message` and an agent\'s send_mail say the same', async () => {
    const { home } = await setup('off')
    const cli = Bun.spawnSync([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'message', 'keeper', 'hi'], { env: { ...process.env, SEEYOURAI_HOME: home }, stdout: 'pipe', stderr: 'pipe' })
    expect([cli.exitCode === 0, cli.stderr.toString().includes('which has no mail')]).toEqual([false, true])
    // An inbox from before: the mail channel writes to it itself, so it has to ask as well.
    mkdirSync(join(home, 'mail', 'caretaker', 'inbox'), { recursive: true })
    const ch = startChannelServer('channels/mail/server.ts', { BOT_NAME: 'helperbot', BOT_MAIL_DIR: join(home, 'mail'), SEEYOURAI_HOME: home })
    try {
      await ch.handshake()
      const r = await ch.call('tools/call', { name: 'send_mail', arguments: { to: 'caretaker', subject: 'x', body: 'restart' } })
      expect(JSON.stringify(r)).toContain('which has no mail')
    } finally { await ch.stop() }
    expect(inbox(home, 'caretaker')).toEqual([])
  })

  test('an update asks the others to prepare for a restart, and says the Steward was not mailed', async () => {
    const { home } = await setup('off')
    const { askRunningAgents } = await import('../src/session/restart-pending.ts')
    const lines = (await askRunningAgents(home, join(home, 'bots'), ['caretaker', 'helperbot'], 'v9', 0)).join('\n')
    expect(lines).toContain('Not mailed (it has no mail; restarted when idle in 2 hours): caretaker.')
    expect(lines).toContain('restarted when idle): helperbot.')
  })
})
