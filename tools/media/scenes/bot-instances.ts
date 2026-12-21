// Clones (instances/instances.ts): live copies of an agent, started for one task each. Each running clone is an indented row under its
// agent in the left list, marked "clone", and opens as its own chat. Start a clone is in the agent's menus.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('is it going to rain tomorrow')`
const NOW = Date.parse('2026-12-02T14:53:00Z')
const READY = { bot: 'helperbot', state: 'ready', detail: 'It is running and can be reached.', channels: [{ name: 'web', health: 'connected' }] }

const INSTANCES = {
  isOwner: true, now: NOW,
  instances: [
    { id: 'i-3f9a1c20', agent: 'helperbot', title: 'Tomato notes: one plan for the spring beds', task: 'Sort the tomato notes into one plan for the spring beds. Sources: the notes folder, the seed order and the garden calendar. Rules: keep every variety name as written, never delete a note, list questions for helperbot at the end. Report the plan as one page with a bed-by-bed table.', state: 'running', created: NOW - 12 * 60_000, address: 'helperbot+i-3f9a1c20', thread: 'i-3f9a1c20', card: 'HELP-7' },
    { id: 'i-9c04be71', agent: 'helperbot', task: 'Check the seed order against the garden calendar', state: 'running', on: 'demo-linux', created: NOW - 95 * 60_000, address: 'helperbot+i-9c04be71', thread: 'i-9c04be71', card: 'HELP-9' },
  ],
}

// The same clones after an update: the first started on an older version, so its chat says so, with a Restart.
const INSTANCES_UPDATED = { ...INSTANCES, version: '2026.12.9', instances: INSTANCES.instances.map((i, n) => (n === 0 ? { ...i, startedOn: '2026.12.4' } : i)) }

// The first clone's login is out of plan: its row and its chat say so, with the reset time and a Restart.
const INSTANCES_LIMITED = { ...INSTANCES, instances: INSTANCES.instances.map((i, n) => (n === 0 ? { ...i, planLimit: { resetsAt: NOW + 4 * 3_600_000 } } : i)) }

// Three clones, three states: working, idle for 3 hours, and waiting on a prompt.
const STATES = {
  ...INSTANCES,
  instances: [
    { ...INSTANCES.instances[0]!, working: true, lastActivityAt: NOW - 20_000 },
    { ...INSTANCES.instances[1]!, working: false, lastActivityAt: NOW - 3 * 3_600_000 },
    { id: 'i-5a77d0e3', agent: 'helperbot', task: 'Order the rain barrel fittings', state: 'running', created: NOW - 5 * 3_600_000, address: 'helperbot+i-5a77d0e3', thread: 'i-5a77d0e3', card: 'HELP-11', working: false, waitingForAnswer: true, lastActivityAt: NOW - 40 * 60_000 },
  ],
}

const ARCHIVED = {
  isOwner: true, now: NOW,
  instances: [
    { id: 'i-7d21e0aa', agent: 'helperbot', task: 'Compare three rain barrels and pick one for the shed', state: 'ended', created: NOW - 200 * 60_000, ended: NOW - 150 * 60_000, endReason: 'Done: picked the 200-litre barrel', address: 'helperbot+i-7d21e0aa', thread: 'i-7d21e0aa', card: 'HELP-5' },
    { id: 'i-52b8f3c1', agent: 'helperbot', task: 'Draft the spring planting calendar', state: 'ended', created: NOW - 26 * 3_600_000, ended: NOW - 25 * 3_600_000, endReason: 'Ended by helperbot', address: 'helperbot+i-52b8f3c1', thread: 'i-52b8f3c1', card: 'HELP-3' },
  ],
}


const PANE = [
  '> Sort the tomato notes into one plan for the spring beds.',
  '',
  '● Reading the notes folder: 14 notes about tomatoes.',
  '● Read(notes/roma-spacing.md)',
  '  ⎿  Read 42 lines',
  '● Read(notes/seed-order.md)',
  '  ⎿  Read 18 lines',
  '',
  '● The two sunny beds by the fence take the Roma plants; cherry goes in',
  '  the third bed. I am writing the plan as one page with a bed-by-bed table.',
  '',
  '● Write(plan/spring-beds.md)',
  '  ⎿  Wrote 36 lines',
  '',
  '✻ Thinking about the questions for helperbot… (12s)',
].join('\n')

export const scenes: Scene[] = [
  shot('clone-row-states-desktop', 'The left list under helperbot (desktop): three clones, one working (green, "working"), one "idle 3h" (grey), one "needs you" (amber)', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [1280, 800],
    ready: `document.querySelectorAll('[data-testid="sidebar-clone-status"]').length === 3`,
    answer: { '**/api/bot/helperbot/state': READY, '**/api/instances*': STATES },
  }),
  shot('home-clone-waiting-desktop', 'Home: "Waiting on you" lists the clone that waits for an answer; a tap opens its chat', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/', size: [1280, 800],
    ready: `!!document.querySelector('[data-testid="waiting-clone"]')`,
    answer: { '**/api/instances*': STATES },
  }),
  shot('clone-waiting-chat-phone', 'The chat of a clone that waits on a prompt (phone): its "is waiting" line is a plain note, with no "Done in" header above it', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-5a77d0e3', size: [390, 844],
    ready: `document.body.innerText.includes('is waiting on a')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': STATES,
      '**/api/chat/helperbot/threads/i-5a77d0e3*': { messages: [
        { id: 'c1', direction: 'in', ts: '2026-12-02T09:50:00Z', text: 'Order the fittings when you have the sizes.' },
        { id: 'c2', direction: 'out', ts: '2026-12-02T10:10:00Z', text: '[See Your AI] Clone i-5a77d0e3 is waiting on a permission prompt on its screen. Nothing answers it for the clone.' },
      ] },
    },
  }),
  shot('clones-archived-phone', 'The agent\'s Archived clones list on a phone: ended clones, newest first, each with its task, when it ended and how, opening its saved chat', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844], ready: drawn,
    // Playwright: the route added last wins, so the archived list answers its own query.
    answer: { '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES, '**/api/instances*recent=1*': ARCHIVED },
    act: async page => {
      await page.getByRole('button', { name: 'Archived clones' }).click()
      await page.waitForFunction(`document.body.innerText.includes('rain barrels') && document.getAnimations().every(a => a.playState !== 'running')`)
    },
  }),
  shot('clones-sidebar-phone', 'The phone\'s Menu open: the agent with two clones as indented rows under it, each its task with a small clone badge on its dot, and a quiet line naming the computer only when it runs on another one (demo-linux)', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844], ready: drawn,
    answer: { '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES },
    act: async page => {
      await page.locator('.menu-btn').click()
      await page.waitForFunction(`document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="sidebar-clone"]').length === 2 && document.getAnimations().every(a => a.playState !== 'running')`)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('sidebar-jobs-phone', 'The phone\'s Menu open: under the agent a row "2 running · 9 queued" with a chip icon and a "2 sub-agents working" line, opened to the two running lines (card id, where it runs, how long) and then the first three queued ones ("queued on demo-mac, behind 6 jobs", then 7, 8) and "and 6 more queued"', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844], ready: drawn,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/fleet*': { bots: [{ bot: 'helperbot', activeAgents: 2 }] },
      '**/api/jobs*': { jobs: [
        { id: 'j-a1', worker: 'demo-linux', status: 'running', createdAt: NOW - 30 * 60_000, startedAt: NOW - 25 * 60_000, agent: 'helperbot', card: { bot: 'helperbot', id: 'HELP-7' } },
        { id: 'j-b2', worker: 'this-computer', status: 'running', createdAt: NOW - 8 * 60_000, startedAt: NOW - 7 * 60_000, agent: 'helperbot', card: { bot: 'helperbot', id: 'HELP-9' } },
        // Six jobs of another agent fill demo-mac; nine of helperbot's wait behind them.
        ...Array.from({ length: 6 }, (_, i) => ({ id: `j-g${i}`, worker: 'demo-mac', status: 'running', createdAt: NOW - 20 * 60_000, startedAt: NOW - 19 * 60_000, agent: 'gardenbot', card: { bot: 'gardenbot', id: `GARD-${i + 1}` } })),
        ...Array.from({ length: 9 }, (_, i) => ({ id: `j-q${i}`, worker: 'demo-mac', status: 'queued', createdAt: NOW - (9 - i) * 60_000, agent: 'helperbot', card: { bot: 'helperbot', id: `HELP-${20 + i}` } })),
      ] },
    },
    act: async page => {
      await page.locator('.menu-btn').click()
      await page.locator('[data-testid="sidebar-jobs"] button').click()
      await page.waitForFunction(`document.querySelectorAll('[data-testid="sidebar-job"]').length === 5 && !!document.querySelector('[data-testid="sidebar-subagents"]') && document.getAnimations().every(a => a.playState !== 'running')`)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('clone-chat-phone', 'One clone\'s own chat on a phone: named "helperbot · clone i-3f9a" with a clone badge, "A clone of helperbot, which is in charge", its short title, and a closed Brief disclosure (the long brief stays out of the way)', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [390, 844],
    ready: `!!document.querySelector('[data-testid="clone-brief"]') && document.querySelector('[data-testid="clone-brief"]').open === false && document.body.innerText.includes('sunny beds')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c0', direction: 'out', ts: '2026-12-02T14:41:00Z', text: 'Clone started: Tomato notes: one plan for the spring beds' },
        { id: 'c1', direction: 'out', ts: '2026-12-02T14:42:00Z', text: 'Hi, I am a clone of helperbot, working on the tomato notes plan. Where would you like to start?' },
        { id: 'c2', direction: 'in', ts: '2026-12-02T14:47:00Z', text: 'Which beds are you planning first?' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T14:48:00Z', text: 'The two sunny beds by the fence. Helperbot decides anything beyond that.' },
      ] },
    },
  }),
  shot('clone-rename-phone', 'One clone\'s page on a phone while the owner renames it: the short title under the name is an editable box holding the current title (Enter saves, Esc cancels)', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20?rename=1', size: [390, 844],
    ready: `!!document.querySelector('[data-testid="clone-title-input"]') && document.querySelector('[data-testid="clone-title-input"]').value.includes('Tomato notes') && document.body.innerText.includes('sunny beds')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c0', direction: 'out', ts: '2026-12-02T14:41:00Z', text: 'Clone started: Tomato notes: one plan for the spring beds' },
        { id: 'c2', direction: 'in', ts: '2026-12-02T14:47:00Z', text: 'Which beds are you planning first?' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T14:48:00Z', text: 'The two sunny beds by the fence. Helperbot decides anything beyond that.' },
      ] },
    },
  }),
  shot('clone-stale-phone', 'One clone\'s chat on a phone after an update: under its name, a quiet line "Started on v2026.12.4; restart it to get newer fixes" with a Restart button (the owner\'s)', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [390, 844],
    ready: `!!document.querySelector('[data-testid="clone-stale"]') && !!document.querySelector('[data-testid="clone-restart"]') && document.body.innerText.includes('sunny beds')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES_UPDATED,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c0', direction: 'out', ts: '2026-12-02T14:41:00Z', text: 'Clone started: Tomato notes: one plan for the spring beds' },
        { id: 'c1', direction: 'in', ts: '2026-12-02T14:47:00Z', text: 'Which beds are you planning first?' },
        { id: 'c2', direction: 'out', ts: '2026-12-02T14:48:00Z', text: 'The two sunny beds by the fence. Helperbot decides anything beyond that.' },
      ] },
    },
  }),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`clone-limit-${kind}`, `A clone whose login is out of plan (${kind}): its status line says it is blocked and when the limit resets, with a Restart that uses the login this computer has now`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [...size],
    ready: `!!document.querySelector('[data-testid="clone-limit-restart"]') && document.body.innerText.includes('sunny beds')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES_LIMITED,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c1', direction: 'out', ts: '2026-12-02T14:42:00Z', text: 'The two sunny beds by the fence take the Roma plants.' },
        { id: 'c2', direction: 'in', ts: '2026-12-02T14:47:00Z', text: 'And the third bed?' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T14:48:00Z', text: 'This clone is blocked by a plan limit: its Claude login is out of plan, so it cannot answer. The limit resets Dec 2, 6:53 PM. Restart it to use the login this computer has now; it continues from its session.' },
      ] },
    },
  })),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`clone-thread-sides-${kind}`, `A clone's thread with three parties (${kind}): the owner and the clone as normal bubbles, the clone's update and reply as clone bubbles with a clone pill, and the clone and its original (helperbot) as compact neutral dashed rows on the left, indented under the clone's avatar column, "Asked helperbot" and "helperbot answered"`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [...size],
    ready: `!!document.querySelector('[data-testid="clone-task"]') && document.querySelectorAll('[data-testid="clone-side-row"]').length === 2 && !document.querySelector('[data-side="note"]') && document.body.innerText.includes('r2 seed order checked') && !!document.querySelector('[data-testid="clone-avatar"]')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c1', direction: 'in', ts: '2026-12-02T14:42:00Z', text: 'Can you check which tomato seeds we already have?' },
        { id: 'c2', direction: 'out', ts: '2026-12-02T14:43:00Z', text: 'On it. I need helperbot to confirm the seed order first.' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T14:43:30Z', side: 'to-original', ask: true, text: 'Did the seed order include the Roma tomatoes, or only the cherry ones?' },
        { id: 'c4', direction: 'out', ts: '2026-12-02T14:46:00Z', side: 'from-original', text: 'The order had both: two packets of Roma and one of cherry.' },
        { id: 'c4b', direction: 'out', ts: '2026-12-02T14:46:30Z', side: 'note', text: 'r2 seed order checked: Roma x2, cherry x1, gate ok' },
        { id: 'c5', direction: 'out', ts: '2026-12-02T14:47:00Z', text: 'Thanks to helperbot, I can say you have both. I will put Roma in the two sunny beds.' },
      ] },
    },
  })),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`clone-terminal-${kind}`, `A clone's Terminal tab (${kind}): its tmux pane, read only, a short Claude Code session about tomato notes, in monospace, scrolled to the bottom`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [...size],
    ready: `!!document.querySelector('[data-testid="clone-tab-terminal"]')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/instances/i-3f9a1c20/terminal': { id: 'i-3f9a1c20', text: PANE },
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [{ id: 'c1', direction: 'out', ts: '2026-12-02T14:42:00Z', text: 'Hi, I am a clone of helperbot, working on the tomato notes plan.' }] },
    },
    act: async page => {
      await page.getByTestId('clone-tab-terminal').click()
      await page.waitForFunction(`document.querySelector('[data-testid="clone-terminal-pane"]')?.textContent.includes('Roma')`)
      // The page does not scroll, so the pane takes the room there is, its note under it on screen, however long the text.
      const foot = () => page.evaluate(() => Math.round(document.querySelector('[data-testid="clone-terminal"]')!.getBoundingClientRect().bottom))
      const short = await foot()
      await page.evaluate(() => { const more = document.createElement('span'); more.id = 'more'; more.textContent = '\n line'.repeat(300); document.querySelector('[data-testid="clone-terminal-pane"]')!.append(more) })
      const long = await foot()
      if (short !== long || long > size[1] || long < size[1] - 60) throw new Error(`the terminal does not fit the page: ${short}, then ${long} of ${size[1]}`)
      await page.evaluate(() => document.getElementById('more')!.remove())
    },
  })),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`clone-terminal-worker-${kind}`, `The Terminal tab of a clone running on another computer, demo-linux (${kind}): a read-only activity view (what the clone reported, not a raw terminal) with a few tool and text lines, and a note that it refreshes`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-9c04be71', size: [...size],
    ready: `!!document.querySelector('[data-testid="clone-tab-terminal"]')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/instances/i-9c04be71/terminal': { id: 'i-9c04be71', kind: 'activity', state: 'working', text: ['Activity of this clone on demo-linux (what it reported, not a raw terminal). Times are local.', 'Working now: a message you send is read at its next step.', '', '14:31:02 tool: Read seed-order.csv', '14:31:09 says: The order has two packets of Roma and one of cherry.', '14:31:20 tool: Read garden-calendar.md', '14:31:41 says: Roma goes in on 14 March; cherry a week later.'].join('\n') },
      '**/api/chat/helperbot/threads/i-9c04be71*': { messages: [{ id: 'c1', direction: 'out', ts: '2026-12-02T14:30:00Z', text: 'Hi, I am a clone of helperbot, checking the seed order against the garden calendar.' }] },
    },
    act: async page => {
      await page.getByTestId('clone-tab-terminal').click()
      await page.waitForFunction(`document.querySelector('[data-testid="clone-terminal-pane"]')?.textContent.includes('Roma')`)
    },
  })),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`clone-continue-${kind}`, `An ended clone's chat (${kind}): its saved messages, the line "This clone has ended", and a Continue button that says it starts a new clone`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-7d21e0aa', size: [...size],
    ready: `!!document.querySelector('[data-testid="clone-continue"]') && document.body.innerText.includes('200-litre')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES, '**/api/instances*recent=1*': ARCHIVED,
      '**/api/chat/helperbot/threads/i-7d21e0aa*': { messages: [
        { id: 'c1', direction: 'in', ts: '2026-12-02T11:30:00Z', text: 'Which of the three rain barrels fits the shed?' },
        { id: 'c2', direction: 'out', ts: '2026-12-02T11:41:00Z', text: 'The 200-litre barrel: it fits under the gutter and holds enough for two dry weeks.' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T12:23:00Z', text: 'Done: picked the 200-litre barrel. The comparison is on card HELP-5.' },
      ] },
    },
  })),
  ...([['phone', [390, 844]], ['desktop', [1600, 900]]] as const).map(([kind, size]) => shot(`clone-long-chat-${kind}`, `A long chat with a clone (${kind}), scrolled up: the clone's name stays at the top, the composer at the foot, and only the messages move`, 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [...size],
    ready: `document.body.innerText.includes('Bed 40 is planned')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: Array.from({ length: 40 }, (_, n) => ({ id: `c${n + 1}`, direction: n % 4 === 0 ? 'in' : 'out', ts: new Date(NOW - (60 - n) * 60_000).toISOString(), text: n % 4 === 0 ? `What about bed ${n + 1}?` : `Bed ${n + 1} is planned.` })) },
    },
    act: async page => {
      // The wheel over the chat, then over the empty side of the page: the page itself must never move or grow.
      for (const [x, y, by] of [[size[0] - 80, 400, 4000], [size[0] - 8, size[1] - 8, 4000], [size[0] - 80, 400, -700]] as const) { await page.mouse.move(x, y); await page.mouse.wheel(0, by); await page.waitForTimeout(150) }
      await page.evaluate(() => window.scrollTo(0, 400))
      await page.waitForTimeout(150)
      const at = await page.evaluate(() => ({ scrollY: window.scrollY, page: document.documentElement.scrollHeight, name: document.querySelector('[data-testid="clone-sub"]')!.getBoundingClientRect().top, composer: document.querySelector('.chat-composer')!.getBoundingClientRect().bottom }))
      if (at.scrollY !== 0 || at.page > size[1] || at.name < 0 || at.composer > size[1]) throw new Error(`the page scrolled, not only the chat: ${JSON.stringify(at)}`)
    },
  })),
]
