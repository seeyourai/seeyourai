// The helpers list: tap "N helpers at work" and see what each sub-agent is doing (components/HelpersSheet.tsx).
// On a phone it rises from the bottom of the agent's Settings page (the 🤖 chip); beside the chat on a wide
// screen it is a pane from the right. The helpers are invented, and answered here (GET /api/bot/helperbot/helpers),
// because the example machine has no live Claude Code session to read them from.

import { COMPOSER_NOISE, shot, text, type Scene } from '../scene-kit.ts'

const T0 = Date.parse('2026-12-02T14:53:00Z')
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString()

const helpers = [
  { id: 'a1', description: 'Review the login change', agentType: 'general-purpose', model: 'claude-opus-5', startedAt: ago(12), lastAt: ago(0.2), running: true, depth: 1, step: 'Read: login.ts' },
  { id: 'a2', description: 'Write the release notes', agentType: 'general-purpose', model: 'claude-sonnet-5', startedAt: ago(7), lastAt: ago(0.5), running: true, depth: 1, step: 'Bash: run tests' },
  { id: 'a3', description: 'Find where sessions expire', agentType: 'Explore', model: 'claude-haiku-5', startedAt: ago(30), lastAt: ago(25), running: false, depth: 1, step: 'Grep: expires_at' },
]
const steps = [
  ['Read: login.ts', 11.5], ['Grep: session', 10], ['Read: session.ts', 9], ['Bash: run tests', 7], ['Edit: login.ts', 5], ['Read: login.test.ts', 3], ['Bash: run tests', 1.5], ['Read: login.ts', 0.2],
].map(([text, min]) => ({ at: ago(min as number), tool: String(text).split(':')[0], text }))

const answer = {
  '**/api/fleet': { bots: [{ bot: 'helperbot', running: true, channels: [], activeAgents: 2 }], peers: [] },
  '**/api/bot/helperbot/helpers': { helpers },
  '**/api/bot/helperbot/helpers?id=a1': { id: 'a1', steps },
}
const WIDE: [number, number] = [1440, 900]
const listShown = `!!document.querySelector('[data-testid="helpers-list"]') && document.querySelectorAll('[data-testid="helper-row"]').length === 3`

export const scenes: Scene[] = [
  shot('helpers-list-phone', 'The helpers of an agent on a phone: tap the 🤖 chip on its Settings and a sheet lists each sub-agent with its model, how long it has run and its latest step', 'board', {
    path: '/bot/helperbot/settings', size: [390, 844], motion: 'reduce', answer,
    ready: `${text('2 agents')}`,
    act: `document.querySelector('[data-testid="settings-helpers"]').click()`,
    then: listShown,
    final: `${text('Review the login change')} && ${text('done 25 min ago')}`,
  }),
  shot('helpers-steps-phone', 'One helper on a phone: its last steps, newest first', 'board', {
    path: '/bot/helperbot/settings', size: [390, 844], motion: 'reduce', answer,
    ready: `${text('2 agents')}`,
    act: async page => {
      await page.locator('[data-testid="settings-helpers"]').click()
      await page.locator('[data-testid="helper-row"]').first().click()
    },
    then: `document.querySelectorAll('[data-testid="helper-step"]').length === 8`,
  }),
  shot('helpers-list-desktop', 'The helpers beside the chat on a wide screen: open Running now in Right now and the helpers at work open as a list under it', 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer, storage: { 'sya:right-now': 'open' },
    ready: `!!document.querySelector('[data-testid="right-now-running-toggle"]')`,
    act: `document.querySelector('[data-testid="right-now-running-toggle"]').click()`,
    then: `document.querySelectorAll('[data-testid="right-now-running-item"]').length === 2`,
    final: `${text('Review the login change')} && ${text('Write the release notes')}`,
  }),
]
