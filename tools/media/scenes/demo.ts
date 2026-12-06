// The main pages, on the made-up bots of examples/demo/seed (stages/demo.ts): the same bots as the
// demo recordings. Desktop pictures are 1280 wide at 1.5x; phones 390 at 2x.

import { COMPOSER_NOISE, shot, text, type Scene, type Shot } from '../scene-kit.ts'

/** The tool-call charts differ by up to 1138 px between two renders of the same page (5 December 2026). */
const INSIGHTS_NOISE = 1300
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

export const scenes: Scene[] = [
  shot('bot', "One bot's page: what it is doing, its chat, and its tabs", 'demo', desk('/bot/gardenbot', 'gardenbot', { clock: 'paused', maxChanged: COMPOSER_NOISE })),
  shot('mail-tab', "Bot Mail: one bot's letters", 'demo', desk('/mail?bot=gardenbot', 'Bed A', { size: [1280, 480] })),
  shot('talk', 'Talk: push to talk with a bot', 'demo', desk('/talk', 'gardenbot', { storage: talk('talk'), clock: 'paused', maxChanged: COMPOSER_NOISE })),
  shot('schedule', 'Schedules: what runs today and in the next 7 days', 'demo', desk('/schedules', 'Today')),
  shot('grid', 'The week, hour by hour', 'demo', desk('/schedules/week', 'price-check')),
  shot('activity', 'Activity: every bot, one list', 'demo', desk('/activity?view=messages', 'gardenbot')),
  shot('machines', 'Machines: this computer and what it has', 'demo', desk('/machines', 'demo-mac')),
  shot('insights', 'Tool calls: what the bots ran, and what it cost', 'demo', desk('/insights', 'Bash', { maxChanged: INSIGHTS_NOISE })),
  shot('usage', 'Usage: cost by day and by bot', 'demo', desk('/usage', 'gardenbot', { size: [1280, 965] })),
  shot('links-phone', 'Links: what the bots serve, one card each (phone)', 'demo', phone('/links', 'Bed planner', { answer: { '**/api/links*': links } })),
  shot('machines-phone', 'Machines: this computer, its computers and the bot mail (phone)', 'demo', phone('/machines', 'demo-mac', { fullPage: true })),
  shot('mail-phone', "Bot Mail on a phone: the bot list, then a bot's letters", 'demo', phone('/mail?bot=gardenbot', 'Bed A', { fullPage: true })),
  shot('usage-phone', 'Usage on a phone: cost by day and by bot', 'demo', phone('/usage', 'gardenbot', { fullPage: true })),
  shot('insights-phone', 'Tool calls on a phone', 'demo', phone('/insights', 'Bash', { fullPage: true, maxChanged: INSIGHTS_NOISE })),
  shot('phone-chat', 'Talk in chat mode on a phone', 'demo', { path: '/talk', size: [390, 780], storage: talk('chat'), clock: 'paused', maxChanged: COMPOSER_NOISE, ready: `${drawn} && ${text('gardenbot')}` }),
]
