// "Right now" on a bot's Chat tab (components/RightNow.tsx): on a wide screen, a panel beside the chat (open,
// and closed); on a phone, or with a canvas up, nothing above the chat (on a desktop the bot list
// already says what the bot is doing). helperbot on the board machine (stages.ts `board`): two cards in
// progress, nine queued, one finished today.

import { NOW } from '../lib/clock.ts'
import { COMPOSER_NOISE, shot, text, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const panelOpen = `!!document.querySelector('[data-testid="right-now"]') && !!document.querySelector('[data-testid="right-now-next"]') && !!document.querySelector('.chat-scroll')`
/** The panel's sub-agent count is the fleet's (GET /api/fleet), which reads live sessions this machine does not have: answered here. */
const twoHelpers = {
  '**/api/fleet': { bots: [{ bot: 'helperbot', running: true, channels: [], activeAgents: 2 }], peers: [] },
  // The live list under the count: two helpers in its session and one job on another computer (all invented).
  '**/api/bot/helperbot/helpers': { helpers: [
    { id: 'a1', description: 'Check the soil sensor readings', agentType: 'general-purpose', model: null, startedAt: new Date(NOW - 12 * 60_000).toISOString(), lastAt: new Date(NOW).toISOString(), running: true, depth: 1, step: null },
    { id: 'a2', description: 'Compare battery prices', agentType: 'Explore', model: null, startedAt: new Date(NOW - 4 * 60_000).toISOString(), lastAt: new Date(NOW).toISOString(), running: true, depth: 1, step: null },
  ] },
  '**/api/jobs**': { jobs: [{ id: 'job-1', worker: 'demo-linux', status: 'running', createdAt: NOW - 9 * 60_000, startedAt: NOW - 8 * 60_000, agent: 'helperbot', card: { bot: 'helperbot', id: 'task-2' } }] },
}
const WIDE: [number, number] = [1440, 900]

export const scenes: Scene[] = [
  shot('right-now-running-open', "Right now with Running now opened: tap the line and the live list sits right under it, each helper or job with a short label, which agent or computer, and how long it has run. Closed unless opened; the choice is remembered on this device", 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer: twoHelpers, storage: { 'sya:right-now': 'open' },
    ready: `${drawn} && ${panelOpen} && !!document.querySelector('button[data-testid="right-now-running-toggle"]')`,
    act: async page => {
      await page.waitForSelector('button[data-testid="right-now-running-toggle"]')
      await page.click('button[data-testid="right-now-running-toggle"]')
      await page.waitForSelector('[data-testid="right-now-running-item"]')
    },
    final: `document.querySelectorAll('[data-testid="right-now-running-item"]').length === 3 && ${text('Check the soil sensor readings')} && ${text('on demo-linux')}`,
  }),
  shot('right-now-none-phone', "An agent's Chat on a phone, with a busy board: no 'Working on' line above the chat, the chat has the screen", 'board', {
    path: '/bot/helperbot', size: [390, 844], motion: 'reduce', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('.chat-scroll')`,
    final: `!document.querySelector('[data-testid="right-now"]') && !document.querySelector('[data-testid="right-now-line"]') && !document.body.innerText.includes('queued') && document.querySelector('.chat-scroll').getBoundingClientRect().height >= 844 * 0.6 - 1`,
  }),
  shot('right-now-desktop', "An agent's Chat on a wide screen with Right now beside it: the cards it is working on, helpers running, what it finished today and what is next. A drag handle between the chat and the pane sets the pane's width (here dragged wider, then double-clicked back)", 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer: twoHelpers, storage: { 'sya:right-now': 'open' },
    ready: `${drawn} && ${panelOpen} && !!document.querySelector('[data-testid="right-now-running"]') && /Running now\\s*3/.test(document.querySelector('[data-testid="right-now-running"]').textContent)`,
    act: async page => {
      const width = async () => await page.evaluate(`document.querySelector('[data-testid="right-now"]').getBoundingClientRect().width`) as number
      const h = await page.getByRole('separator', { name: 'Resize Right now' }).boundingBox()
      if (!h || h.height < 200) throw new Error(`Right now's handle is missing or flat (${h ? Math.round(h.height) : 0}px)`)
      const w0 = await width()
      const x = h.x + Math.max(h.width / 2, 1), y = h.y + Math.min(400, h.height / 2)
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let i = 1; i <= 8; i++) await page.mouse.move(x - (80 * i) / 8, y)
      await page.mouse.up()
      const w1 = await width()
      if (!(w1 > w0 + 40)) throw new Error(`Right now did not widen: ${w0} -> ${w1}`)
      // The width comes back on the next paint (the remembered default), so wait for that rather than the click returning.
      await page.getByRole('separator', { name: 'Resize Right now' }).dblclick({ position: { x: 0, y: 300 }, force: true })
      await page.waitForFunction(start => {
        const w = document.querySelector('[data-testid="right-now"]')?.getBoundingClientRect().width ?? 0
        return Math.abs(w - start) <= 8
      }, w0)
      const w2 = await width()
      if (Math.abs(w2 - w0) > 8) throw new Error(`a double-click did not put the width back: ${w0} -> ${w2}`)
    },
    final: `!document.querySelector('[data-testid="right-now-line"]') && document.querySelectorAll('[data-testid="right-now-working"] [data-testid="right-now-card"]').length === 2 && document.querySelectorAll('[data-testid="right-now-next"] [data-testid="right-now-card"]').length === 0`,
  }),
  shot('right-now-wide-desktop', "Right now dragged far to the left: the chat keeps a readable column and its sections flow into two columns. The width is remembered on this device", 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer: twoHelpers, storage: { 'sya:right-now': 'open' },
    ready: `${drawn} && ${panelOpen} && !!document.querySelector('[data-testid="right-now-running"]') && /Running now\\s*3/.test(document.querySelector('[data-testid="right-now-running"]').textContent)`,
    act: async page => {
      const width = async () => await page.evaluate(`document.querySelector('[data-testid="right-now"]').getBoundingClientRect().width`) as number
      const h = await page.getByRole('separator', { name: 'Resize Right now' }).boundingBox()
      if (!h || h.height < 200) throw new Error(`Right now's handle is missing or flat (${h ? Math.round(h.height) : 0}px)`)
      const w0 = await width()
      const x = h.x + Math.max(h.width / 2, 1), y = h.y + Math.min(400, h.height / 2)
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let i = 1; i <= 12; i++) await page.mouse.move(x - (700 * i) / 12, y)
      await page.mouse.up()
      await page.waitForTimeout(500)
      const w1 = await width()
      if (!(w1 > 600)) throw new Error(`Right now did not go wide: ${w0} -> ${w1}`)
    },
    final: `document.querySelector('[data-testid="right-now"]').getBoundingClientRect().width > 600 && document.querySelector('.chat-scroll').getBoundingClientRect().width >= 400`,
  }),
  shot('right-now-collapsed-desktop', 'Right now hidden (the button above the chat, or Hide side panel in the agent menu): the chat takes the width', 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, storage: { 'sya:right-now': 'closed' },
    ready: `${drawn} && !!document.querySelector('.chat-scroll')`,
    final: `!document.querySelector('[data-testid="right-now"]') && !document.querySelector('[data-testid="right-now-line"]')`,
  }),
  shot('right-now-canvas-desktop', 'With a canvas up, the canvas takes the right side and there is no Working-on line above the chat, because the agent list already shows it (wide screen)', 'canvas-view', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && !!document.querySelector('.chat-scroll')`,
    final: `!document.querySelector('[data-testid="right-now"]') && !document.querySelector('[data-testid="right-now-line"]')`,
  }),
]
