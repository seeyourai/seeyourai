// Schedule runs on the timeline (stages/schedule-timeline.ts), phone views: Activity with the
// schedule rows and their filter chip, and helperbot's chat with a schedule's runs as small
// centred lines.

import { shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', size: [390, 844] as [number, number] } as const

export const scenes: Scene[] = [
  shot('schedule-activity-phone', 'Activity with schedule runs: each fire of a schedule is a row for its agent, with its name and cron; one that was skipped or not delivered is marked as a problem, and "schedule" is a filter chip of its own (phone)', 'schedule-timeline', {
    ...base, path: '/activity?view=messages',
    ready: `document.querySelectorAll('.act-row[data-kind="schedule"]').length >= 5 && document.body.innerText.includes('sprinkler-check')`,
  }),
  shot('schedule-chat-phone', "helperbot's chat with schedule runs as small centred lines: the morning brief once, and the sprinkler check that ran eight times, folded into one line, \"8 runs since the last message\", with how often it runs and a link to all its runs (phone)", 'schedule-timeline', {
    ...base, path: '/bot/helperbot', storage: {},
    ready: `document.body.innerText.includes('8 runs since the last message') && document.body.innerText.includes('Dry until evening')`,
    act: `(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = s.scrollHeight; s.dispatchEvent(new Event('scroll')) })()`,
    then: `(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = s.scrollHeight; return s.scrollTop > 0 && s.scrollTop + s.clientHeight >= s.scrollHeight - 2 })()`,
  }),
]
