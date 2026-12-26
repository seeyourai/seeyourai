// Every route the dashboard calls has an access rule (access/scope-policy), or a written decision here that it is
// the owner's alone. A route with neither is refused to every device below Owner (default deny), and the screen that
// calls it shows "this device's access scope does not allow this" on an approved phone: this test fails first.

import { describe, expect, test } from 'bun:test'
import { classifyRoute, scopeAllows } from '../src/access/scope-policy.ts'
import { dashboardCalls, examplePath } from './fixtures/dashboard-calls.ts'
import { mayCall } from '../src/ui/may-call.ts'
import { allowedItems, botMenuItems, menuRoute } from '../src/ui/bot-menu.ts'

/** A call whose last segment is chosen at run time: the real paths it can be. */
const EXPANDS: Record<string, string[]> = {
  'POST /api/bot/helperbot/helperbot': ['/api/bot/helperbot/start', '/api/bot/helperbot/stop', '/api/bot/helperbot/remove'],
  'POST /api/devices/key/helperbot': ['/api/devices/key/enroll/begin', '/api/devices/key/enroll/finish', '/api/devices/key/proof/begin', '/api/devices/key/proof/finish', '/api/devices/key/remove'],
}

/**
 * Routes the dashboard calls that have NO rule on purpose: only an Owner device (or this computer) gets them. Each says
 * why. A screen that offers one of these hides it, or says which device can, on a device below Owner.
 */
const OWNER_ONLY: Record<string, string> = {
  // Reads that carry what a lower level cannot see today.
  'GET /api/about-you': 'the owner\'s own profile, personal',
  'GET /api/claude-accounts': 'the Claude accounts of this computer, their plans and what is left; the route asks for Full',
  'GET /api/brain-changes': 'the agent\'s change queue; the route lets only the owner or the agent itself read it',
  'GET /api/brain-changes/c-0123abcd': 'one change with its full memory text',
  'GET /api/brain-changes/review': 'Memory & learning: learned and waiting memory text; the route is the owner\'s',
  'GET /api/brain-changes/feed': 'Home\'s Feed: learned memory text across every agent; the route refuses a device below Owner (a member gets their own agents through member-policy)',
  'GET /api/instances/i-0123abcd/terminal': 'a clone\'s pane: everything it sees; the route asks for the owner\'s session',
  'GET /api/peers/watch': 'who this computer watches and how it reaches the owner; the route asks for an Owner device',
  // Writes, starts, ends and config: never lowered here.
  'PUT /api/about-you': 'writes the owner\'s profile',
  'PUT /api/bot-groups': 'changes the agent folders',
  'PUT /api/bot/helperbot/avatar-still': 'saves an agent\'s picture still',
  'POST /api/bot/helperbot/billing': 'Bill to and an API key',
  'POST /api/bot/helperbot/sdk': 'the Agent SDK key and workspace',
  'POST /api/bot/helperbot/disable': 'stops an agent and keeps it off',
  'POST /api/bot/helperbot/enable': 'lets a disabled agent start',
  'POST /api/bot/helperbot/sleep': 'puts an agent to sleep',
  'POST /api/bot/helperbot/display-name': 'renames an agent',
  'POST /api/bot/helperbot/rename-id': 'renames an agent\'s id and folders',
  'POST /api/bot/helperbot/interrupt': 'Esc in an agent\'s pane',
  'POST /api/brain-changes/c-0123abcd/drop': 'deletes held text',
  'POST /api/brain-changes/c-0123abcd/flag': 'takes back what an agent learned',
  'POST /api/brain-changes/c-0123abcd/restore': 'puts it back',
  'POST /api/brain-changes/c-0123abcd/undo': 'undoes a change to an agent\'s brain',
  'POST /api/brain-changes/c-0123abcd/generalize': 'asks the Steward to rewrite a learned line',
  'POST /api/brain-changes/c-0123abcd/generalize-revise': 'asks the Steward again',
  'POST /api/capacity/plan': 'asks every provider for its plan now',
  'POST /api/computer-names': 'renames a computer on this dashboard; the route asks for the owner\'s session',
  'POST /api/claude-accounts': 'adds a Claude account; like every call under it, the route asks for the owner\'s signed-in session',
  'POST /api/claude-accounts/change': 'the order of the accounts, on or off, their names, and whether the next one is used',
  'POST /api/claude-accounts/helperbot/remove': 'takes an account off the list',
  'POST /api/claude-accounts/helperbot/login': 'starts a Claude sign-in',
  'POST /api/claude-accounts/helperbot/login/code': 'the code of a Claude sign-in',
  'POST /api/claude-accounts/helperbot/login/cancel': 'ends a Claude sign-in',
  'POST /api/exposure/review': 'asks the Steward for a review',
  'POST /api/gap-notice/dismiss': 'hides the notice for every device (a lower device hides it on itself only)',
  'POST /api/instances': 'starts a clone: a shell on this computer or a worker',
  'POST /api/instances/i-0123abcd/continue': 'starts a clone again',
  'POST /api/instances/i-0123abcd/interrupt': 'Esc in a clone\'s pane',
  'POST /api/instances/i-0123abcd/rename': 'renames a clone',
  'POST /api/instances/i-0123abcd/restart': 'ends a clone and starts another',
  'POST /api/instances/i-0123abcd/wake': 'types into a clone\'s pane',
  'POST /api/peers/watch': 'turns on watching another computer',
  'POST /api/runtime/old-builds': 'removes old builds from disk',
}

const calls = dashboardCalls()
const expanded = calls.flatMap(c => (EXPANDS[`${c.method} ${c.path}`] ?? [c.path]).map(path => ({ ...c, path })))

describe('every route the dashboard calls has a rule or a written decision', () => {
  test('the dashboard\'s calls are read out of its source', () => {
    expect(calls.length).toBeGreaterThan(200)
    const keys = new Set(calls.map(c => `${c.method} ${c.path}`))
    for (const k of ['GET /api/brain-changes/feed', 'GET /api/instances', 'POST /api/instances', 'GET /api/bot-groups', 'PUT /api/bot-groups', 'GET /api/gap-notice', 'POST /api/gap-notice/dismiss', 'POST /api/chat/helperbot/threads/helperbot/send']) {
      expect([k, keys.has(k)]).toEqual([k, true])
    }
    expect(examplePath('/api/instances/\0/end')).toBe('/api/instances/i-0123abcd/end')
    expect(examplePath('/api/bot/\0/history\0')).toBe('/api/bot/helperbot/history')
    expect(examplePath('/api/brain-changes/feed?days=\0')).toBe('/api/brain-changes/feed')
  })

  test('no call is left to default deny without a decision', () => {
    const missing = expanded.filter(c => classifyRoute(c.method, c.path) === null && !Object.hasOwn(OWNER_ONLY, `${c.method} ${c.path}`))
    // A new route here: add a rule in access/scope-policy.ts at the lowest level that already sees that data, or add it
    // to OWNER_ONLY with why, and make the screen hide what a lower device cannot do.
    expect(missing.map(c => `${c.method} ${c.path} (${c.file})`)).toEqual([])
  })

  test('every decision is still a call the dashboard makes, and still has no rule', () => {
    const made = new Set(expanded.map(c => `${c.method} ${c.path}`))
    expect(Object.keys(OWNER_ONLY).filter(k => !made.has(k))).toEqual([])
    expect(Object.keys(OWNER_ONLY).filter(k => { const [m, p] = k.split(' ') as [string, string]; return classifyRoute(m, p) !== null })).toEqual([])
    for (const why of Object.values(OWNER_ONLY)) expect(why.length).toBeGreaterThan(5)
  })
})

describe('the newest screens on an approved phone (No Terminal, the default)', () => {
  const phone = (method: string, path: string) => scopeAllows('no-terminal', method, path)
  const chat = (method: string, path: string) => scopeAllows('chat', method, path)

  test('it reads the clones list, the agent folders and the computer-was-off notice', () => {
    expect(phone('GET', '/api/instances')).toBe(true)
    expect(phone('GET', '/api/bot-groups')).toBe(true)
    expect(phone('GET', '/api/gap-notice')).toBe(true)
    expect(chat('GET', '/api/bot-groups')).toBe(true)
    expect(chat('GET', '/api/gap-notice')).toBe(true)
    // The clones list carries each clone's task, which a Chat only device does not see (as helpers' steps).
    expect(chat('GET', '/api/instances')).toBe(false)
  })

  test('the Settings reads open at No Terminal, the transcript and the exposure report at Full', () => {
    for (const p of ['billing', 'sdk', 'checks', 'harness/preflight', 'harness/switch']) {
      expect([p, phone('GET', `/api/bot/helperbot/${p}`), chat('GET', `/api/bot/helperbot/${p}`)]).toEqual([p, true, false])
    }
    for (const p of ['/api/setup', '/api/new-bot', '/api/runtime/old-builds', '/api/schedules/source', '/api/schedules/payload']) expect([p, phone('GET', p)]).toEqual([p, true])
    expect(chat('GET', '/api/schedules/preview')).toBe(true)
    expect(phone('GET', '/api/bot/helperbot/sdk-transcript')).toBe(false)
    expect(scopeAllows('full', 'GET', '/api/bot/helperbot/sdk-transcript')).toBe(true)
    expect(phone('GET', '/api/exposure')).toBe(false)
    expect(scopeAllows('full', 'GET', '/api/exposure')).toBe(true)
  })

  test('nothing that starts, ends, writes or carries memory text was lowered', () => {
    for (const k of Object.keys(OWNER_ONLY)) {
      const [m, p] = k.split(' ') as [string, string]
      expect([k, scopeAllows('full', m, p)]).toEqual([k, false])
    }
    expect(classifyRoute('POST', '/api/instances/i-0123abcd/end')).toBe('owner')
    expect(scopeAllows('member', 'GET', '/api/instances')).toBe(false)
  })
})

describe('the page offers only what the device may do (ui/may-call.ts)', () => {
  const phone = { loaded: true, owner: false, session: true, scope: 'no-terminal' as const }

  test('asked of the same table: an approved phone reads the clones list but is not offered starting one', () => {
    expect(mayCall(phone, 'GET', '/api/instances')).toBe(true)
    expect(mayCall(phone, 'POST', '/api/instances')).toBe(false)
    expect(mayCall(phone, 'GET', '/api/brain-changes/feed')).toBe(false)
    expect(mayCall({ ...phone, scope: 'chat' }, 'GET', '/api/instances')).toBe(false)
    expect(mayCall({ ...phone, scope: 'member' }, 'GET', '/api/bot-groups')).toBe(false)
  })

  test('the owner, a page with no session (sign-in off, this computer) and a page before /api/access answers are offered everything', () => {
    expect(mayCall({ ...phone, owner: true }, 'POST', '/api/instances')).toBe(true)
    expect(mayCall({ ...phone, session: false }, 'POST', '/api/instances')).toBe(true)
    expect(mayCall({ ...phone, loaded: false }, 'POST', '/api/instances')).toBe(true)
  })

  test('the agent menu drops Start a clone, Put to sleep, Disable and Move on a phone, and keeps Restart and the tabs', () => {
    const sections = botMenuItems({ remote: false, running: true, lead: false, canMove: true })
    const may = (id: Parameters<typeof menuRoute>[0]) => { const r = menuRoute(id, 'helperbot'); return !r || mayCall(phone, r.method, r.path) }
    expect(allowedItems(sections, may)).toEqual([['open-new-tab', 'copy-name'], ['board', 'memory', 'settings'], ['notify', 'restart']])
    expect(allowedItems(sections, id => { const r = menuRoute(id, 'helperbot'); return !r || mayCall({ ...phone, owner: true }, r.method, r.path) })).toEqual(sections)
    expect(allowedItems(botMenuItems({ remote: false, running: true, lead: false, canMove: false, disabled: true }), may).flat()).not.toContain('enable')
  })
})
