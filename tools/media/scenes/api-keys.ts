// The owner's API keys: the list on the Usage page (one in use, one to be used up, one whose credit is gone, one that jobs from agents cannot use, one left alone), the form to
// add one, and the switch on a computer's page. The answer of /api/api-keys is made up here: no key is in it, nor in the form.

import type { ApiKeysAnswer, ApiKeyView } from '../../../src/api-keys/view.ts'
import { shot, text, type Scene, type Shot } from '../scene-kit.ts'

const still = { motion: 'reduce', init: "document.cookie = 'sya_session=example-media-owner; Path=/'" } as const
const NEW_YEAR = Date.parse('2027-01-01T00:00:00Z')
const key = (n: number, o: Partial<ApiKeyView>): ApiKeyView => ({
  id: `k-0000000${n}`, name: '', last4: '', on: true, amountUsd: 0, usedUsd: 0, renewsAt: NEW_YEAR, useUp: false, runningUsd: 0, running: 0, computers: ['this-computer', 'demo-linux'], ...o,
})
const answer: ApiKeysAnswer = {
  max: 20,
  keys: [
    key(1, { name: 'Monthly credit', last4: 'x7Qa', amountUsd: 100, usedUsd: 21.4, useUp: true, ahead: true, runningUsd: 5, running: 1, expires: { on: '2026-12-14', monthly: true }, renewsAt: Date.parse('2026-12-15T00:00:00Z') }),
    key(2, { name: 'Team workspace', last4: 'm2Kd', amountUsd: 40, usedUsd: 3.1, workspaceId: 'wrkspc_example', computers: ['demo-linux'] }),
    key(3, { name: 'Old trial', last4: '9fTz', amountUsd: 10, usedUsd: 4.75, refused: 'credit' }),
    key(4, { name: 'Home credit', last4: 'h8Rn', amountUsd: 25, computers: ['this-computer'] }),
    key(5, { name: 'Spare', last4: 'Lw3c' }),
  ],
  computers: [{ name: 'this-computer', here: true, agents: false }, { name: 'demo-linux', agents: true }, { name: 'demo-mac', agents: false }],
}
const answers = { '**/api/api-keys': answer }

const list: Omit<Shot, 'size'> = { ...still, path: '/usage', answer: answers, ready: text('Team workspace'), clip: '[data-testid="api-keys"]' }
const add: Omit<Shot, 'size'> = {
  ...still, path: '/usage', answer: answers, ready: text('Team workspace'),
  act: async page => {
    await page.getByRole('button', { name: 'Add a key', exact: true }).click()
    await page.getByLabel('Name', { exact: true }).fill('Second account')
    await page.getByLabel('Its credit runs out on (optional)').fill('2031-03-31')
    await page.getByLabel('Use about this much until that date ($)').fill('50')
    await page.getByRole('switch', { name: 'Use it up', exact: true }).click()
    await page.getByRole('switch', { name: 'demo-linux', exact: true }).click()
  },
  then: text('Computers that may use it'),
}
const computer: Omit<Shot, 'size'> = { ...still, path: '/machines/demo-linux', answer: { ...answers, '**/api/jobs?*': { jobs: [], total: 0 } }, ready: text('Jobs may use API keys'), clip: '[data-testid="computer-api-keys"]' }

export const apiKeyScenes: Scene[] = [
  shot('api-keys-phone', 'The API keys on the Usage page, on a phone: in the order they are used up, about how much of each is used this month, and one whose credit is gone', 'ai-setup', { ...list, size: [390, 2300] }),
  shot('api-keys-desktop', 'The API keys on the Usage page, on desktop', 'ai-setup', { ...list, size: [1280, 1040] }),
  shot('api-keys-add-phone', 'Add an API key, on a phone: its name, the key, the day its credit runs out, the amount until then, "Use it up", the computers that may use it, and what is optional', 'ai-setup', { ...add, size: [390, 1160] }),
  shot('api-keys-add-desktop', 'Add an API key, on desktop', 'ai-setup', { ...add, size: [1280, 1000] }),
  shot('api-keys-computer-phone', 'A computer\'s page on a phone: the switch "Jobs may use API keys", on, and that the computer could read a key while such a job runs', 'overview', { ...computer, size: [390, 844] }),
  shot('api-keys-computer-desktop', 'A computer\'s page on desktop: the switch "Jobs may use API keys"', 'overview', { ...computer, size: [1280, 880] }),
]
