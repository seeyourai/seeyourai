// The main pages, on the made-up bots of examples/demo/seed (stages/demo.ts): the same bots as the
// demo recordings. Desktop pictures are 1280 wide at 1.5x; phones 390 at 2x.

import { pacePerDay } from '../../../src/plan/pace.ts'
import { COMPOSER_NOISE, shot, text, type Scene, type Shot } from '../scene-kit.ts'

const talk = (mode: 'talk' | 'chat', bot = 'gardenbot') => ({ 'sya:talk-bot': bot, 'sya:talk-mode': mode, 'sya:talk-full': '0' })
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const desk = (path: string, ready: string, more: Partial<Shot> = {}): Shot => ({ path, size: [1280, 800], scale: 1.5, ready: `${drawn} && ${text(ready)}`, ...more })

/** The Links page answered with two made-up bots' links (no demo bot declares any). */
const link = (label: string, port: number, ok: boolean | null, note: string | null = null) => ({
  label, url: `http://demo-mac:${port}/`, note, group: null, image: null, embed: null, embedBlocked: null, height: null,
  hostRelative: false, probeUrl: `http://127.0.0.1:${port}/`, ok, status: ok ? 200 : null, detail: null,
})
const links = {
  generatedAt: '2026-12-01T12:00:00Z', file: 'links.json',
  bots: [
    { bot: 'gardenbot', path: '', present: true, problems: [], links: [link('Bed planner', 5173, true, 'Which bed gets what, this spring.'), link('Watering log', 5180, false)] },
    { bot: 'helperbot', path: '', present: true, problems: [], links: [link('Shopping list', 5190, null)] },
  ],
  remote: [], hosts: [],
}
const phone = (path: string, ready: string, more: Partial<Shot> = {}): Shot => ({ path, size: [390, 844], scale: 2, ready: `${drawn} && ${text(ready)}`, ...more })
/** The Usage page waits for its four spend numbers and for the Plans section (both cards drawn). */
const usageReady = 'All time'
const plansDrawn = `${text('7-day meter')} && document.querySelectorAll('[data-testid="plan-card"]').length === 2 && !!document.querySelector('[data-testid="plan-card"] svg')`

/** GET /api/plan-meter with two made-up Claude accounts: one a week in (64%, calibrated, steady burn), one new (22%, too few samples). */
const sample = (i: number) => {
  const at = new Date(Date.parse('2026-11-28T12:00:00Z') + i * 4 * 3600_000)
  const pct = Math.round((i * 4 / 24 * 14.8 + Math.sin(i) * 0.8) * 10) / 10
  return { at: at.toISOString(), pct: Math.max(0, Math.min(64, i === 26 ? 64 : pct)) }
}
const NOW = Date.parse('2026-12-02T20:00:00Z')
/** A believable week of work per hour (dollars): quiet nights, two busy days, a lull on the third. 168 hours from the window start, nothing after now. */
const FROM = Date.parse('2026-12-05T12:00:00Z') - 168 * 3600_000
const hourly = {
  from: FROM,
  costs: Array.from({ length: 168 }, (_, i) => {
    const t = FROM + i * 3600_000
    if (t >= NOW) return 0
    const hod = new Date(t).getUTCHours() // evenings and mornings in the US, so the quiet stretch is 04:00-12:00 UTC
    if (hod >= 4 && hod < 12) return 0
    const day = Math.floor(i / 24)
    const base = [3.2, 5.8, 6.4, 2.6][day] ?? 0
    const wave = 0.55 + 0.45 * Math.sin(i * 1.7) * Math.cos(i * 0.6)
    return i % 7 === 3 ? 0 : Math.round(base * wave * (hod >= 17 && hod < 22 ? 1.6 : 1) * 100) / 100
  }),
}
const planMeter = {
  computer: 'demo-mac', generatedAt: new Date(NOW).toISOString(),
  accounts: [
    {
      account: 'a***@example.com', computers: ['demo-mac'], also: ['demo-host', 'demo-linux', 'demo-studio'], agents: ['helperbot', 'homebot'],
      nowPct: 64, resetsAt: '2026-12-05T12:00:00Z', burnPerDay: 12, projectedAtReset: 96,
      pace: { usedPct: 64, weekGonePct: 61.9, ratio: 1.03, perDay: pacePerDay(64, Date.parse('2026-12-05T12:00:00Z'), NOW, 12) },
      switches: [{ at: '2026-11-30T12:00:00Z', computer: 'demo-mac' }],
      calibration: { dollarsPer1Pct: 3.4, from: '2026-11-30T20:00:00Z', to: '2026-12-02T20:00:00Z', hours: 48, risePts: 24, dollars: 81.6, samples: 288 },
      calibrationNote: null,
      spark: Array.from({ length: 27 }, (_, i) => sample(i)), hourly, samples: 1560,
    },
    {
      account: 'b***@example.com', computers: ['demo-host', 'demo-linux', 'demo-studio'], also: ['demo-mac'], agents: ['homebot'],
      nowPct: 22, resetsAt: '2026-12-06T09:00:00Z', burnPerDay: null, projectedAtReset: null,
      pace: { usedPct: 22, weekGonePct: 46.4, ratio: 0.47, perDay: pacePerDay(22, Date.parse('2026-12-06T09:00:00Z'), NOW, null) },
      calibration: null, calibrationNote: 'not enough samples yet',
      spark: [], samples: 6,
    },
  ],
}
/** A week by kind of work (invented): what each kind cost and who spent it, with unlabeled and no-card work as rows of their own. */
const kindsReport = {
  since: '7d', by: 'kind', groups: [], outliers: [], agents: [], sessions: [],
  unattributed: { costUsd: 6.2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, byAgent: {}, bySource: {} },
  kinds: [
    { kind: 'feature', label: 'Feature', costUsd: 24.6, share: 0.39, lines: 61, split: { main: 9.4, subagents: 8.1, clones: 0, jobs: 7.1 } },
    { kind: 'ui', label: 'UI', costUsd: 14.3, share: 0.23, lines: 38, split: { main: 6.2, subagents: 8.1, clones: 0, jobs: 0 } },
    { kind: 'bug', label: 'Bug fix', costUsd: 9.8, share: 0.16, lines: 29, split: { main: 5.1, subagents: 0, clones: 2.4, jobs: 2.3 } },
    { kind: 'no-card', label: 'On no card', costUsd: 6.2, share: 0.1, lines: 22, split: { main: 6.2, subagents: 0, clones: 0, jobs: 0 } },
    { kind: 'review', label: 'Review', costUsd: 5.4, share: 0.09, lines: 12, split: { main: 0, subagents: 5.4, clones: 0, jobs: 0 } },
    { kind: 'unlabeled', label: 'Unlabeled', costUsd: 2.1, share: 0.03, lines: 7, split: { main: 2.1, subagents: 0, clones: 0, jobs: 0 } },
  ],
}
const usageAnswer = { answer: { '**/api/plan-meter*': planMeter }, ready: `${drawn} && ${text(usageReady)} && ${plansDrawn}` }

export const scenes: Scene[] = [
  shot('bot', "One agent's page: what it is doing, its chat, and its tabs", 'demo', desk('/bot/gardenbot', 'gardenbot', { clock: 'paused', maxChanged: COMPOSER_NOISE })),
  shot('talk', 'Talk: push to talk with an agent', 'demo', desk('/talk', 'gardenbot', { storage: talk('talk'), clock: 'paused', maxChanged: COMPOSER_NOISE })),
  shot('schedule', 'Schedules: what runs today and in the next 7 days', 'demo', desk('/schedules?view=list', 'Today')),
  shot('grid', 'The week, hour by hour', 'demo', desk('/schedules?view=week', 'price-check')),
  shot('activity', 'Activity: every agent, one list', 'demo', desk('/activity?view=messages', 'gardenbot')),
  shot('machines', 'Machines: this computer and what it has', 'demo', desk('/machines', 'demo-mac')),
  shot('usage', 'Usage: cost by day and by agent', 'usage', desk('/usage', usageReady, { size: [1280, 1080], ...usageAnswer })),
  shot('links-phone', 'Links: what the agents serve, one card each (phone)', 'demo', phone('/links', 'Bed planner', { answer: { '**/api/links*': links } })),
  shot('machines-phone', 'Machines: this computer, its computers and the agent mail (phone)', 'demo', phone('/machines', 'demo-mac', { fullPage: true })),
  shot('usage-phone', 'Usage on a phone: four numbers and the plan meters, the rest behind All the numbers', 'usage', phone('/usage', usageReady, { size: [390, 1010], ...usageAnswer })),
  shot('usage-phone-details', 'Usage on a phone with All the numbers open: what is empty is left out', 'usage', phone('/usage', usageReady, { size: [390, 2400], storage: { 'sya:usage-details': '1' }, ...usageAnswer })),
  ...([['phone', [390, 844]], ['desktop', [1280, 800]]] as const).map(([kind, size]) => shot(`usage-kinds-${kind}`, `Usage by kind of work (${kind}): what each kind cost and its share, split into main session, sub-agents, clones and jobs`, 'usage', {
    path: '/usage', size: [...size], storage: { 'sya:usage-details': '1' }, ready: `!!document.querySelector('[data-testid="kind-rows"]')`,
    answer: { '**/api/plan-meter*': planMeter, '**/api/board/usage?by=kind*': kindsReport },
    act: async page => { await page.locator('[data-testid="kind-rows"]').evaluate(e => e.closest('section')?.scrollIntoView({ block: 'start' }) ?? e.scrollIntoView({ block: 'center' })) },
  })),
  shot('activity-tool-failed-phone', 'Activity on a phone: a tool call that failed, with the tool and what it said', 'demo', phone('/activity?view=messages', 'Tool failed')),
  shot('phone-chat', 'Talk in chat mode on a phone', 'demo', { path: '/talk', size: [390, 780], storage: talk('chat'), clock: 'paused', maxChanged: COMPOSER_NOISE, ready: `${drawn} && ${text('gardenbot')}` }),
]
