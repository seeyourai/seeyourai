// People on the Access page and the approval cards (src/ui/people-ui.ts, components/PeopleSection.tsx, AccessView's
// ApprovalSelect). Invented data only: the person Alex, the agents helperbot and gardenbot, the phone demo-phone.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DeviceRequestInfo, PersonInfo, SessionInfo } from '../src/ui/api.ts'
import { DeviceApprovalCard } from '../src/ui/components/DeviceApprovals.tsx'
import { PeopleSectionView } from '../src/ui/components/PeopleSection.tsx'
import { ApprovalSelect, DeviceRow, isPersonSession } from '../src/ui/views/AccessView.tsx'
import {
  agentsLine, approveLabel, canApproveForPerson, heldPersonNote, heldPersonOf, personSummary, removeConfirmText, showSignInOffWarning, SIGN_IN_OFF_WARNING,
  startTarget, targetFromValue, targetReady, targetValue, toggleName, type ApprovalTarget,
} from '../src/ui/people-ui.ts'

const alex: PersonInfo = {
  id: 'per_a2b3c4d5e6f7g2h3i4j5k6l7m2', name: 'Alex', role: 'member',
  agents: [{ id: 'bot_1', name: 'helperbot', displayName: 'Helper' }],
  devices: [{ id: 'dev_1', name: 'demo-phone', lastSeen: Date.UTC(2026, 11, 12) }],
}
const empty: PersonInfo = { ...alex, id: 'per_z2y3x4w5v6u7t2s3r4q5p6o7n2', name: 'Sam B', agents: [], devices: [] }
const agents = [{ name: 'helperbot', displayName: 'Helper' }, { name: 'gardenbot', displayName: 'Garden' }]
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

const request = (over: Partial<DeviceRequestInfo> = {}): DeviceRequestInfo => ({
  id: 'a'.repeat(32), code: 'K7Q2', ip: '192.0.2.10', hostname: null, device: 'demo-phone · Chrome on Android', name: 'demo-phone', shortSignIn: null,
  createdAt: Date.UTC(2026, 11, 13), expiresAt: Date.UTC(2026, 11, 14), status: 'pending', decidedAt: null, claimedAt: null, ...over,
})

describe('people-ui words and rules', () => {
  test('the approve button names the person and the agents', () => {
    expect(approveLabel({ kind: 'level', scope: 'chat' }, [alex])).toBe('Approve')
    expect(approveLabel({ kind: 'person', id: alex.id }, [alex])).toBe('Let in for Alex (Helper)')
    expect(approveLabel({ kind: 'new', name: ' Alex ', agents: ['helperbot', 'gardenbot'] }, [])).toBe('Let in for Alex (helperbot and gardenbot)')
    expect(approveLabel({ kind: 'new', name: '', agents: [] }, [])).toBe('Let in for a new person')
  })
  test('what is complete enough to send', () => {
    expect(targetReady({ kind: 'level', scope: 'full' }, null)).toBe(true)
    expect(targetReady({ kind: 'person', id: alex.id }, [alex])).toBe(true)
    expect(targetReady({ kind: 'person', id: empty.id }, [alex, empty])).toBe(false) // no agents: the server would say 400
    expect(targetReady({ kind: 'person', id: 'per_gone' }, [alex])).toBe(false)
    expect(targetReady({ kind: 'new', name: 'Alex', agents: [] }, [])).toBe(false)
    expect(targetReady({ kind: 'new', name: '  ', agents: ['helperbot'] }, [])).toBe(false)
    expect(targetReady({ kind: 'new', name: 'Alex', agents: ['helperbot'] }, [])).toBe(true)
  })
  test('the select value round-trips and a bad one falls back to the default level', () => {
    for (const t of [{ kind: 'level', scope: 'chat' }, { kind: 'person', id: alex.id }] as ApprovalTarget[]) expect(targetFromValue(targetValue(t), t)).toEqual(t)
    expect(targetFromValue('new', { kind: 'level', scope: 'full' })).toEqual({ kind: 'new', name: '', agents: [] })
    const typed: ApprovalTarget = { kind: 'new', name: 'Al', agents: ['helperbot'] }
    expect(targetFromValue('new', typed)).toBe(typed)
    expect(targetFromValue('level:owner', typed)).toEqual({ kind: 'level', scope: 'no-terminal' })
    expect(targetFromValue('nonsense', typed)).toEqual({ kind: 'level', scope: 'no-terminal' })
  })
  test('sign-in rules', () => {
    expect(canApproveForPerson('on')).toBe(true)
    expect(canApproveForPerson('off')).toBe(false)
    expect(canApproveForPerson('watch')).toBe(false)
    expect(canApproveForPerson(undefined)).toBe(false)
    expect(showSignInOffWarning('off')).toBe(true)
    expect(showSignInOffWarning('watch')).toBe(true)
    expect(showSignInOffWarning('on')).toBe(false)
    expect(showSignInOffWarning(undefined)).toBe(false)
  })
  test('small helpers', () => {
    expect(agentsLine([])).toBe('no agents')
    expect(agentsLine(['a'])).toBe('a')
    expect(agentsLine(['a', 'b', 'c'])).toBe('a, b and c')
    expect(toggleName(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleName(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(toggleName(['a'], 'a', true)).toEqual(['a'])
    expect(personSummary(alex)).toBe('Helper · 1 device')
    expect(removeConfirmText(alex)).toContain('signs out 1 device')
    expect(removeConfirmText(empty)).toContain('No device is signed in')
    expect(heldPersonNote('Alex')).toBe('This device is signed in as Alex. Approving it at a level gives it more than Alex has.')
    expect(heldPersonOf({ heldPerson: { id: alex.id, name: 'Alex' } })).toEqual({ id: alex.id, name: 'Alex' })
    expect(heldPersonOf({ heldPerson: { id: 1 } })).toBeNull()
    expect(heldPersonOf({})).toBeNull()
    // What the server sends: the id alone; the name comes from the people list.
    expect(heldPersonOf({ heldPerson: alex.id }, [alex])).toEqual({ id: alex.id, name: alex.name })
    expect(heldPersonOf({ heldPerson: alex.id })).toEqual({ id: alex.id, name: 'a person' })
    expect(heldPersonOf({ heldPerson: 'per_short' })).toBeNull()
    expect(startTarget({ id: alex.id, name: 'Alex' })).toEqual({ kind: 'person', id: alex.id })
    expect(startTarget(null)).toEqual({ kind: 'level', scope: 'no-terminal' })
  })
})

describe('the People section', () => {
  test('offers Talk only and Same as me, with the one-line meaning, and shows the current choice', () => {
    const noop = async () => {}
    const handlers = { setAgents: noop, setTrust: noop, rename: noop, remove: noop, signOutDevice: noop, renameDevice: noop }
    const talk = html(createElement(PeopleSectionView, { people: [alex], agents, signIn: 'on', handlers }))
    expect(talk).toContain('Talk only')
    expect(talk).toContain('Same as me')
    expect(talk).toContain('Their phone still opens only those agents and chats, but the agent can do anything for them that it can do for you, short of changing who gets in.')
    const full = html(createElement(PeopleSectionView, { people: [{ ...alex, trust: 'full' }], agents, signIn: 'on', handlers }))
    const checkedLabel = (h: string) => /<input type="radio"[^>]*checked=""[^>]*\/><span><strong>([^<]*)</.exec(h)?.[1]
    expect(checkedLabel(talk)).toBe('Talk only')
    expect(checkedLabel(full)).toBe('Same as me')
  })

  test('lists a person with agent checkboxes, devices, Rename and Remove', () => {
    const noop = async () => {}
    const h = html(createElement(PeopleSectionView, { people: [alex], agents, signIn: 'on', handlers: { setAgents: noop, setTrust: noop, rename: noop, remove: noop, signOutDevice: noop, renameDevice: noop }, sessions: [{ id: 'handle1', deviceId: 'dev_1' } as SessionInfo] }))
    expect(h).toContain('People')
    expect(h).toContain('Alex')
    expect(h).toContain('demo-phone')
    expect(h).toContain('Remove person')
    expect(h).toContain('Rename')
    expect(h).toContain('Sign out')
    const helperBox = /<input type="checkbox"[^>]*aria-label="Helper for Alex"[^>]*>/.exec(h)?.[0] ?? ''
    const gardenBox = /<input type="checkbox"[^>]*aria-label="Garden for Alex"[^>]*>/.exec(h)?.[0] ?? ''
    expect(helperBox).toContain('checked')
    expect(gardenBox).not.toContain('checked')
    expect(h).not.toContain('data-testid="people-signin-off"')
  })
  test('the sign-in-off warning shows when sign-in is not required, and only then', () => {
    for (const mode of ['off', 'watch'] as const) {
      const h = html(createElement(PeopleSectionView, { people: [alex], agents, signIn: mode }))
      expect(h).toContain('data-testid="people-signin-off"')
      expect(h).toContain(SIGN_IN_OFF_WARNING.replace(/'/g, '&#x27;'))
    }
    expect(html(createElement(PeopleSectionView, { people: [alex], agents, signIn: 'on' }))).not.toContain('people-signin-off')
    expect(html(createElement(PeopleSectionView, { people: null, agents, signIn: undefined }))).not.toContain('people-signin-off')
  })
  test('nobody yet, and a person who has no device yet', () => {
    expect(html(createElement(PeopleSectionView, { people: [], agents, signIn: 'on' }))).toContain('data-testid="people-none"')
    expect(html(createElement(PeopleSectionView, { people: [empty], agents, signIn: 'on' }))).toContain('No device yet')
  })
  test('a person\'s agent that is no longer on this computer stays listed, so it can be taken away', () => {
    const gone: PersonInfo = { ...alex, agents: [{ id: 'bot_9', name: 'oldbot', displayName: 'oldbot' }] }
    expect(html(createElement(PeopleSectionView, { people: [gone], agents, signIn: 'on' }))).toContain('aria-label="oldbot for Alex"')
  })
})

describe('the approval row', () => {
  const sel = (target: ApprovalTarget, signIn: 'off' | 'watch' | 'on' | undefined, req = request()) =>
    html(createElement(ApprovalSelect, { request: req, target, people: [alex, empty], agents, signIn, disabled: false, onChange: () => {} }))
  test('offers the levels, "For a person" with each member, and New person…', () => {
    const h = sel({ kind: 'level', scope: 'no-terminal' }, 'on')
    expect(h).toContain('label="For a person"')
    expect(h).toContain('value="person:per_a2b3c4d5e6f7g2h3i4j5k6l7m2"')
    expect(h).toContain('For Alex (Helper)')
    expect(h).toContain('New person…')
    expect(h).not.toContain('data-testid="person-needs-signin"')
    expect(h).not.toContain('disabled=""')
  })
  test('with sign-in off the person choices are disabled and the reason is said', () => {
    const h = sel({ kind: 'level', scope: 'no-terminal' }, 'off')
    expect(h).toContain('data-testid="person-needs-signin"')
    expect(h).toContain('Turn on Require sign-in first')
    expect((h.match(/<option[^>]*disabled=""/g) ?? []).length).toBe(3) // Alex, Sam B, New person
  })
  test('New person… shows a name and the agent checkboxes', () => {
    const h = sel({ kind: 'new', name: 'Alex', agents: ['helperbot'] }, 'on')
    expect(h).toContain('data-testid="new-person-fields"')
    expect(h).toContain('aria-label="Person&#x27;s name"')
    expect(h).toContain('aria-label="Garden for the new person"')
  })
  test('a re-ask from a device that holds a person\'s session says so', () => {
    const h = sel({ kind: 'person', id: alex.id }, 'on', request({ heldPerson: { id: alex.id, name: 'Alex' } }))
    expect(h).toContain('data-testid="held-person-note"')
    expect(h).toContain('This device is signed in as Alex.')
    expect(h).toContain('selected')
  })
  test('the chat card offers "For a person…" and shows the held-person note', () => {
    const plain = html(createElement(DeviceApprovalCard, { bot: 'helperbot', request: request(), reason: '' }))
    expect(plain).toContain('data-testid="device-for-person"')
    expect(plain).toContain(`href="/approve?id=${'a'.repeat(32)}"`)
    expect(plain).not.toContain('held-person-note')
    expect(html(createElement(DeviceApprovalCard, { bot: 'helperbot', request: request({ heldPerson: { id: alex.id, name: 'Alex' } }), reason: '' }))).toContain('held-person-note')
  })
})

describe('a device approved for a person, in the devices list', () => {
  const personal = { id: 'handle1', kind: 'device', label: 'demo-phone', createdAt: 1, expiresAt: 2, ip: null, hostname: null, device: null, lastSeenAt: null, deviceId: 'dev_1', name: 'demo-phone', person: { id: alex.id, name: 'Alex' }, scope: 'member' } as unknown as SessionInfo
  test('is told apart, and gets no level choice, Terminal switch or Make Owner', () => {
    expect(isPersonSession(personal)).toBe(true)
    expect(isPersonSession({ ...personal, person: undefined, scope: 'full' } as SessionInfo)).toBe(false)
    const h = html(createElement(DeviceRow, { s: personal, mine: false, busy: false, onRevoke: () => {}, onRenamed: () => {} }))
    expect(h).toContain('for Alex')
    expect(h).not.toContain('Scope for')
    expect(h).not.toContain('Make Owner')
  })
  test('an ordinary device keeps its level choice', () => {
    const h = html(createElement(DeviceRow, { s: { ...personal, person: undefined, scope: 'full' } as SessionInfo, mine: false, busy: false, onRevoke: () => {}, onScope: () => {}, onRenamed: () => {} }))
    expect(h).toContain('Scope for')
  })
})
