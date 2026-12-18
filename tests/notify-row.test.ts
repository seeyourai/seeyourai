// "Get notified when a bot writes" (ui/notify-row.ts): which row shows on Home and More, in and out
// of the Android app, for each state the app reports; and the page telling the app which chat is open.

import { describe, expect, test } from 'bun:test'
import { canNotify, enableOutcome, notifyRow, OFFER_TITLE, readNotifyStatus, tellAppViewing, type NotifyStatus } from '../src/ui/notify-row.ts'
import { NOTIFY_CHOICES, notifyChoiceLabel } from '../src/ui/notify-choice.ts'

const app = (notify?: number) => ({ seeyourai: { shellVersion: '0.5.0', capabilities: { call: 4, update: 2, ...(notify ? { notify } : {}) }, call() {}, on() {} } })
const st = (o: Partial<NotifyStatus> = {}): NotifyStatus => ({ enabled: false, permission: 'granted', state: 'off', computer: 'demo-host', batteryLimited: false, ...o })
const row = (status: NotifyStatus | null, o: { phase?: 'idle' | 'working' | 'denied' | 'failed'; dismissed?: boolean; can?: boolean } = {}) =>
  notifyRow({ can: o.can ?? true, status, phase: o.phase ?? 'idle', dismissed: o.dismissed ?? false })

describe('can this page offer notifications', () => {
  test('only in an app with notify', () => {
    expect(canNotify({})).toBe(false)
    expect(canNotify(app())).toBe(false) // 0.4.x: no notify
    expect(canNotify(app(1))).toBe(true)
    expect(canNotify({ seeyourai: { capabilities: { notify: 1 } } })).toBe(false) // no call/on
  })
  test('nothing at all outside it, or before the app has answered', () => {
    expect(row(st(), { can: false })).toEqual({ more: null, home: null })
    expect(row(null)).toEqual({ more: null, home: null })
  })
})

describe('the row', () => {
  test('off: the offer on Home and More, saying nothing goes through anyone else', () => {
    const r = row(st())
    expect(r.more?.kind).toBe('offer')
    expect(r.more?.title).toBe(OFFER_TITLE)
    expect(r.more?.line).toContain('Nothing goes through anyone else')
    expect(r.more?.button).toEqual({ label: 'Turn on', action: 'enable', disabled: false })
    expect(r.home).toEqual(r.more)
  })
  test('dismissed on Home: More still offers it', () => {
    const r = row(st(), { dismissed: true })
    expect(r.home).toBeNull()
    expect(r.more?.kind).toBe('offer')
  })
  test('turning on, refused, failed', () => {
    expect(row(st(), { phase: 'working' }).more?.button).toEqual({ label: 'Turning on…', action: 'enable', disabled: true })
    const denied = row(st(), { phase: 'denied' }).more!
    expect([denied.kind, denied.button?.label]).toEqual(['denied', 'Try again'])
    expect(denied.line).toContain('Android')
    expect(row(st(), { phase: 'failed' }).more?.line).toBe('That did not work. Try again.')
  })
  test('on: nothing on Home; More says where it stands, with Turn off', () => {
    const on = row(st({ enabled: true, state: 'connected' }))
    expect(on.home).toBeNull()
    expect(on.more?.line).toBe('On · connected to demo-host')
    expect(on.more?.button).toEqual({ label: 'Turn off', action: 'disable', disabled: false })
    expect(on.more?.battery).toBeNull()
    expect(row(st({ enabled: true, state: 'retrying' })).more?.line).toBe('On · trying to reach demo-host')
    expect(row(st({ enabled: true, state: 'connecting', computer: '' })).more?.line).toBe('On · connecting to your computer…')
  })
  test('on, but Android limits its battery or hides its notifications', () => {
    expect(row(st({ enabled: true, state: 'connected', batteryLimited: true })).more?.battery).toContain('delay')
    expect(row(st({ enabled: true, state: 'connected', permission: 'off' })).more?.line).toContain('Android is not showing them')
  })
  test('signed out: paused, on Home too (dismissed or not), no ×-able offer', () => {
    const r = row(st({ enabled: true, state: 'signed-out' }), { dismissed: true })
    expect(r.home?.kind).toBe('paused')
    expect(r.more?.line).toContain('Sign in to demo-host again')
  })
  test('an older dashboard', () => {
    expect(row(st({ enabled: true, state: 'unsupported' })).more?.kind).toBe('unsupported')
  })
})

describe('what the app says', () => {
  test('a status, cleaned', () => {
    expect(readNotifyStatus({ enabled: true, permission: 'granted', state: 'connected', computer: 'demo-host', batteryLimited: true }))
      .toEqual({ enabled: true, permission: 'granted', state: 'connected', computer: 'demo-host', batteryLimited: true })
    expect(readNotifyStatus({ enabled: false, state: 'weird', computer: '<b>x</b>' })).toEqual(st({ permission: 'off', computer: '' }))
    for (const bad of [null, 1, {}, { enabled: 'yes' }]) expect(readNotifyStatus(bad)).toBeNull()
  })
  test('a refusal', () => {
    expect(enableOutcome({ code: 'denied' })).toBe('denied')
    expect(enableOutcome(new Error('x'))).toBe('failed')
  })
  test('the open chat goes to the app, only an app with notify', () => {
    const calls: unknown[] = []
    const w = { seeyourai: { capabilities: { notify: 1 }, on() {}, call: (n: string, a: unknown) => { calls.push([n, a]); return Promise.resolve(null) } } }
    tellAppViewing('helperbot', undefined, w)
    tellAppViewing(null, undefined, w)
    expect(calls).toEqual([['notify.viewing', { bot: 'helperbot' }], ['notify.viewing', { bot: null }]])
    const old = { seeyourai: { capabilities: { call: 4 }, on() {}, call: () => { throw new Error('must not be called') } } }
    tellAppViewing('helperbot', undefined, old)
  })
})

describe('a clone\'s chat on screen', () => {
  test('is said as the clone\'s, and only to an app that knows the difference', () => {
    const calls: unknown[] = []
    const app = (notify: number) => ({ seeyourai: { capabilities: { notify }, on() {}, call: (n: string, a: unknown) => { calls.push([n, a]); return Promise.resolve(null) } } })
    tellAppViewing('helperbot', 'i-0a1b2c3d', app(1))
    expect(calls).toEqual([])
    tellAppViewing('helperbot', 'i-0a1b2c3d', app(2))
    expect(calls).toEqual([['notify.viewing', { bot: 'helperbot', thread: 'i-0a1b2c3d' }]])
  })
})

describe('the per-bot notification choice', () => {
  test('three choices, All messages first (the default)', () => {
    expect(NOTIFY_CHOICES.map(c => [c.mode, c.label])).toEqual([['on', 'All messages'], ['urgent', 'Urgent only'], ['off', 'Off']])
  })
  test('the old stored values map onto it; a missing or odd one reads as All messages', () => {
    expect(notifyChoiceLabel('on')).toBe('All messages')
    expect(notifyChoiceLabel('urgent')).toBe('Urgent only')
    expect(notifyChoiceLabel('off')).toBe('Off')
    for (const odd of [undefined, null, '', 'loud', 1]) expect(notifyChoiceLabel(odd)).toBe('All messages')
  })
})
