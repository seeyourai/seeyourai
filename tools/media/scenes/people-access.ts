// People access (SYA-751): a member's messenger on a phone, and the owner's side: the Access page's People
// section and the device approval with "For a person" chosen. A device approved for a person sees the
// messenger and nothing else, so the member scenes answer GET /api/access as a member browser, GET /api/me
// as the one list of agents it gets, and the person's own thread. All names are invented.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.UTC(2026, 11, 2, 14, 53)
const MIN = 60_000
const DAY = 24 * 60 * 60 * 1000
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * MIN).toISOString()

const MEMBER_ACCESS = {
  profile: 'locked', signIn: 'on', terminal: false, configured: true, pin: true, password: false, passkeys: 0,
  scope: 'member', owner: false, widened: [], ignored: [],
}
const ME = (agents: { name: string; displayName: string }[]) => ({
  person: { id: 'p_alex0000000000000000000a', name: 'Alex', role: 'member' },
  agents: agents.map(a => ({ ...a, picture: false, running: true, thread: 'p_alex' })),
  voice: { transcribe: true, speak: true },
  push: { publicKey: '' },
})
const msg = (id: string, direction: 'in' | 'out', text: string, ago: number) => ({ id, direction, text, ts: iso(ago) })
// 'in' = from the person, 'out' = from the agent.
const HELPER_CHAT = {
  messages: [
    msg('m1', 'in', 'Good morning! What should I plant in the raised bed this week?', 22),
    msg('m2', 'out', 'Good morning, Alex! Lettuce and spinach do well now. Peas can go in along the fence.', 21),
    msg('m3', 'in', 'Lovely, I will plant spinach and peas tomorrow.', 12),
    msg('m4', 'out', 'Sounds good. Spinach likes the cooler corner of the bed. Want a reminder for tomorrow morning?', 11),
  ],
  hasMore: false,
}
const GARDEN_CHAT = { messages: [msg('g1', 'in', 'Did the sprinklers run today?', 95), msg('g2', 'out', 'Yes, both zones ran at 06:00 for ten minutes.', 94)], hasMore: false }
const HELPER_ONLY = [{ name: 'helperbot', displayName: 'helperbot' }]
const BOTH = [...HELPER_ONLY, { name: 'gardenbot', displayName: 'gardenbot' }]

const memberReady = (words: string) => `!!document.querySelector('[data-testid=messenger]') && document.body.innerText.includes(${JSON.stringify(words)})`
const member = { size: [390, 844] as [number, number], motion: 'reduce' as const }

// The owner's side.
const OWNER_ACCESS = {
  profile: 'locked', signIn: 'on', terminal: true, configured: true, pin: true, password: false, passkeys: 1,
  remoteSignIn: { pin: false, password: false }, scope: 'owner', owner: true, widened: [], ignored: [],
}
const PEOPLE = {
  people: [
    { id: 'p_owner00000000000000000000', name: 'Jordan', role: 'owner', agents: [], devices: [] },
    { id: 'p_alex0000000000000000000a', name: 'Alex', role: 'member', agents: [{ id: 'helperbot', name: 'helperbot', displayName: 'helperbot' }],
      devices: [{ id: 'dev_k3j7q2m4xw5zr6tb2nvy7hcpda', name: "Alex's phone", lastSeen: NOW - 14 * MIN }] },
    { id: 'p_blake000000000000000000b', name: 'Blake', role: 'member', agents: [{ id: 'helperbot', name: 'helperbot', displayName: 'helperbot' }, { id: 'gardenbot', name: 'gardenbot', displayName: 'gardenbot' }], devices: [] },
  ],
}
const BOTS = { bots: BOTH.map(a => ({ bot: a.name, displayName: a.displayName, running: true })) }
const DEVICES = {
  notifier: { kind: 'none', describe: 'none set up' }, pending: [], recent: [], mine: '',
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, hosts: [] },
  sessions: [{
    id: '1'.repeat(32), kind: 'device', label: `"Alex's phone" (approved for Alex)`, createdAt: NOW - 3 * DAY, expiresAt: NOW + 87 * DAY,
    ip: '192.0.2.44', hostname: 'demo-host.lan', device: 'Chrome on Android', lastSeenAt: NOW - 14 * MIN, scope: 'member',
    deviceId: 'dev_k3j7q2m4xw5zr6tb2nvy7hcpda', name: "Alex's phone", approvedAt: NOW - 3 * DAY, person: { id: 'p_alex0000000000000000000a', name: 'Alex' },
  }],
}
const owner = { '**/api/access': OWNER_ACCESS, '**/api/people': PEOPLE, '**/api/bots': BOTS, '**/api/devices': DEVICES, '**/api/devices/names': { names: {} } }

export const scenes: Scene[] = [
  shot('member-messenger-one-agent', "A member's phone with one agent: the messenger opens straight into the chat on Alex's own thread, with the voice and picture buttons", 'chat-edit', {
    ...member, path: '/',
    answer: { '**/api/access': MEMBER_ACCESS, '**/api/me': ME(HELPER_ONLY), '**/api/chat/helperbot/threads/p_alex**': HELPER_CHAT },
    ready: `${memberReady('plant spinach and peas')} && !!document.querySelector('[data-testid=messenger-mic]')`,
    maxChanged: 1000,
  }),
  shot('member-messenger-list', "A member's phone with two agents: the simple list, each row an agent and its last message", 'chat-edit', {
    ...member, path: '/',
    answer: {
      '**/api/access': MEMBER_ACCESS, '**/api/me': ME(BOTH),
      '**/api/chat/helperbot/threads/p_alex**': HELPER_CHAT, '**/api/chat/gardenbot/threads/p_alex**': GARDEN_CHAT,
    },
    ready: `${memberReady('both zones ran')} && document.querySelectorAll('[data-testid=messenger-row]').length === 2`,
  }),
  shot('access-people', 'Access page on a desktop: the People section with the owner and two members, their agents, and one member\'s device', 'computers', {
    size: [1280, 800], motion: 'reduce', path: '/access', answer: owner,
    ready: `!!document.querySelector('[data-testid=people-section]') && document.querySelectorAll('[data-testid=person-card]').length === 3 && document.querySelectorAll('[data-testid=person-device]').length === 1 && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`,
    act: `document.querySelector('[data-testid=people-section]').scrollIntoView({ block: 'start' })`,
    clip: { js: `document.querySelector('[data-testid=people-section]').closest('section') ?? document.querySelector('[data-testid=people-section]')` },
    pad: [16, 16, 16],
  }),
  shot('access-approve-for-person', 'The device approval with For a person chosen: Alex and Blake to pick from, and New person…', 'computers', {
    size: [1280, 800], motion: 'reduce', path: '/approve?id=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
    answer: {
      ...owner,
      '**/api/devices/requests/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4': {
        request: {
          id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', ip: '192.0.2.44', hostname: 'demo-host.lan',
          device: 'Chrome on Android', name: "Alex's phone", shortSignIn: null,
          createdAt: NOW - 2 * MIN, expiresAt: NOW + 13 * MIN, status: 'pending', decidedAt: null, claimedAt: null,
        },
      },
    },
    ready: `!!document.querySelector('[data-testid=for-a-person]') && document.body.innerText.includes('For a person: Alex')`,
    act: async page => { await page.click('[data-testid=for-a-person] button:has-text("For a person: Alex")') },
    then: `!!document.querySelector('[data-testid=for-a-person] [aria-checked=true]')`,
  }),
]
