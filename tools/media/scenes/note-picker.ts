// Reminders from its notes on an agent's Settings (stage `settings`): the card in four states, on a phone. The state is
// given here (invented), so the pictures do not depend on the stage's .env.

import { NO_LOGIN } from '../../../src/lib/bot/note-picker-view.ts'
import { takeShot, type Scene } from '../scene-kit.ts'

const CONFIG = {
  bot: 'helperbot', path: 'bots/helperbot.env',
  entries: [{ key: 'BOT_CMD', value: 'claude --permission-mode auto', secret: false, masked: false }],
}
const HARNESS = { bot: 'helperbot', current: 'claude-code', harnesses: [{ id: 'claude-code', label: 'Claude Code', available: true, lacks: [] }], imports: [], usesTelegram: true, previous: {} }
const PANEL = '[data-testid="note-picker"]'
const ready = `!!document.querySelector('.app') && !!document.querySelector('${PANEL} [data-testid="note-picker-week"]')`

const state = (over: Record<string, unknown>) => ({ bot: 'helperbot', mode: 'off', unavailable: null, warnings: [], week: null, ...over })
const answer = (picker: unknown) => ({
  '**/api/bot/helperbot/config': CONFIG, '**/api/bot/helperbot/config?*': CONFIG,
  '**/api/bot/helperbot/note-picker': picker,
  '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS,
})
const week = { looked: 14, withNotes: 7, nothingFitted: 4, late: 1, medianMs: 1500, top: [{ name: 'release-steps', count: 4 }, { name: 'chat-style', count: 2 }, { name: 'garden-watering', count: 2 }] }

const scene = (name: string, about: string, picker: unknown): Scene => ({
  name, file: `${name}.webp`, about, stage: 'settings',
  shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 3200], scale: 2, motion: 'reduce', answer: answer(picker), ready, clip: PANEL }),
})

export const scenes: Scene[] = [
  scene('note-picker-off-phone', "An agent's Settings, Reminders from its notes on a phone: Off chosen (the default), nothing in the last 7 days yet", state({})),
  scene('note-picker-on-phone', "An agent's Settings, Reminders from its notes on a phone: Remind it chosen, with the last 7 days (messages looked at, went with notes, nothing fitted, too late, usual time) and the notes picked most", state({ mode: 'show', week })),
  scene('note-picker-restart-phone', "An agent's Settings, Reminders from its notes on a phone, just turned on: the agent still runs with Off until it restarts, with a Restart when idle button in the card", state({ mode: 'show', running: 'off' })),
  scene('note-picker-unavailable-phone', "An agent's Settings, Reminders from its notes on a phone, for an agent that cannot use it: the reason in plain words and Remind it and Only write down greyed out", state({ unavailable: NO_LOGIN })),
]
