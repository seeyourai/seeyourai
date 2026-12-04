import { describe, expect, test } from 'bun:test'
import { ageOf, telegramSteps, type StepsState } from '../src/ui/telegram-steps.ts'

type Pending = { code: string; senderId: string; expired: boolean }
const fresh = (): StepsState & { access: { pending: Pending[] } } => ({
  enabled: false, hasToken: false,
  plugin: { state: 'missing' },
  observed: null,
  access: { dmPolicy: 'pairing', allowFrom: [], pending: [] },
})
const ok = { ok: true as const, username: 'example_bot', sharedWith: [] }
const steps = (st: StepsState, t: Parameters<typeof telegramSteps>[1] = null) => Object.fromEntries(telegramSteps(st, t).map(s => [s.id, s]))

describe('telegramSteps', () => {
  test('in the order they can be done, each unmet one saying what to do', () => {
    const s = telegramSteps(fresh(), null)
    expect(s.map(x => x.id)).toEqual(['plugin', 'token', 'tested', 'on', 'connected', 'allowed'])
    expect(s.every(x => !x.done && x.todo)).toBe(true)
    expect(s[0]).toMatchObject({ action: 'install' })
  })

  test('a plugin that is only turned off says turn it on', () => {
    const st = fresh(); st.plugin.state = 'disabled'
    expect(steps(st).plugin!.todo).toContain('Turn plugin on')
  })

  test('the token counts as working only from a test of the SAVED token', () => {
    const st = fresh(); st.hasToken = true
    expect(steps(st).tested).toMatchObject({ done: false, action: 'test' })
    expect(steps(st, ok).tested).toMatchObject({ done: true, label: 'Token works (@example_bot)' })
    expect(steps(st, { ok: false, reason: 'Telegram did not accept this token' }).tested!.todo).toContain('did not accept')
  })

  test('connected is what is observed, not what is configured', () => {
    const st = fresh(); st.plugin.state = 'installed'; st.hasToken = true; st.enabled = true
    st.observed = { running: false, health: 'not-connected', detail: 'bot not running' }
    expect(steps(st).connected!.todo).toContain('Start the bot')
    st.observed = { running: true, health: 'not-connected', detail: 'no process for it' }
    expect(steps(st).connected).toMatchObject({ done: false, action: 'restart' })
    st.observed = { running: true, health: 'connected', detail: 'telegram channel up' }
    expect(steps(st).connected!.done).toBe(true)
    st.observed = { running: true, health: 'unknown', detail: 'could not read processes' }
    expect(steps(st).connected!.todo).toContain('could not read processes')
  })

  test('on with the plugin missing: install it first, not restart', () => {
    const st = fresh(); st.enabled = true
    st.observed = { running: true, health: 'not-connected', detail: 'x' }
    expect(steps(st).connected).toMatchObject({ done: false, todo: 'Install the plugin, then restart the bot.' })
  })

  test('someone allowed: a pending code says approve it; an allowlist says add an id; nobody-at-all says change the policy', () => {
    const st = fresh()
    expect(steps(st).allowed!.todo).toContain('Send your bot a message')
    st.access.pending = [{ code: 'a1b2c3', senderId: '111', expired: false }]
    expect(steps(st).allowed!.todo).toContain('Approve the code')
    st.access.pending = [{ code: 'a1b2c3', senderId: '111', expired: true }]
    expect(steps(st).allowed!.todo).toContain('Send your bot a message')
    st.access.dmPolicy = 'allowlist'
    expect(steps(st).allowed!.todo).toContain('Add your Telegram user id')
    st.access.dmPolicy = 'disabled'
    expect(steps(st).allowed!.todo).toContain('Nobody may message it')
    st.access.dmPolicy = 'pairing'; st.access.allowFrom = ['111']
    expect(steps(st).allowed).toMatchObject({ done: true, label: 'Someone can message it (1)' })
  })

  test('all done', () => {
    const st = fresh()
    Object.assign(st, { hasToken: true, enabled: true, observed: { running: true, health: 'connected', detail: '' } })
    st.plugin.state = 'installed'; st.access.allowFrom = ['111']
    expect(telegramSteps(st, ok).every(s => s.done)).toBe(true)
  })
})

test('ageOf', () => {
  expect(ageOf(1000, 1000 + 30_000)).toBe('just now')
  expect(ageOf(0, 5 * 60_000)).toBe('5 min ago')
  expect(ageOf(0, 2 * 3600_000)).toBe('2 h ago')
  expect(ageOf(10, 0)).toBe('just now')
})
