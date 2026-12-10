// Speech setup (Talk, when the host cannot turn speech into text yet) and a bot's "Runs on" on Ollama
// (its Settings). What the host says about itself is made up here: both pages are a live check, so the
// scenes answer /api/voice, /api/speech and the provider routes with example values.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'
import { NOW } from '../lib/clock.ts'

const BOT = 'helperbot'
const VOICE = {
  transcribe: { ok: false, missing: ['whisper-cli', 'the speech model'] },
  speak: { ok: false, missing: [], voice: 'piper:example' },
  maxBytes: 25_000_000,
  pending: 0,
}
const PART = (id: string, label: string, state: 'ok' | 'setup' | 'manual') => ({ id, label, state, path: `/example/${id}`, detail: '' })
const MISSING = {
  host: 'demo-host',
  plan: {
    ready: false, can: true,
    parts: [PART('whisper', 'whisper-cli', 'setup'), PART('model', 'speech model', 'setup'), PART('ffmpeg', 'ffmpeg', 'ok')],
    will: ['Install whisper-cli with Homebrew.', 'Download the small English speech model.', 'Transcribe a test tone to check it works.'],
    download: { bytes: 488_000_000 }, manual: [],
  },
  running: false,
}
const WORKING = {
  ...MISSING, running: true,
  progress: { step: 'model', text: 'Downloading the speech model', done: 210_000_000, total: 488_000_000 },
}
const FAILED = {
  ...MISSING,
  result: { at: NOW - 4 * 60_000, ok: false, why: 'download', error: 'The download stopped at 61%: the connection was reset.', fix: { text: 'Check the connection, then try again. Or fetch the model by hand:', command: 'seeyourai speech setup' } },
}
const BY_HAND = {
  ...MISSING,
  plan: { ...MISSING.plan, can: false, will: [], download: undefined, manual: [{ text: 'Install Homebrew, then run:', command: 'brew install whisper-cpp' }] },
}

const talk = (name: string, status: object, size: [number, number], more: object = {}) =>
  shot(name, `Talk on a host that cannot hear yet: ${name.replace(/^speech-setup-/, '').replace(/-/g, ' ')}`, 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/talk?bot=${BOT}`, size,
    storage: { 'sya:talk-mode': 'chat' },
    act: `document.querySelector('[aria-label="Set up speech"]').click()`,
    answer: { '**/api/voice': VOICE, '**/api/speech': status },
    ready: `!!document.querySelector('[aria-label="Set up speech"]')`,
    then: `!!document.querySelector('[data-testid=speech-setup]:not([data-state=loading])')`,
    ...more,
  })

const MODELS = {
  ok: true, url: 'http://127.0.0.1:11434',
  models: [
    { name: 'qwen3:8b', size: 5_200_000_000, numCtx: 8192, tools: true },
    { name: 'llama3.2:3b', size: 2_000_000_000, numCtx: 32768, tools: true },
    { name: 'tiny-chat:latest', size: 800_000_000, numCtx: null, tools: false },
  ],
}
const PROVIDER = {
  bot: BOT, provider: 'ollama', model: 'qwen3:8b', context: '16000', replies: 'text', url: MODELS.url,
  blocker: 'BOT_CMD still names the Telegram channel.',
  suggestedTextCmd: 'claude --disallowedTools mcp__web__reply mcp__web__react',
  notes: ['Set ANTHROPIC_AUTH_TOKEN to ollama in the .env.'],
  mcpSnippet: '{ "mcpServers": { "web": { "command": "seeyourai" } } }',
  configDir: '/example/claude-config', rev: 'r1',
}
const ollama = (name: string, size: [number, number]) =>
  shot(name, `Settings: ${BOT} runs on a local Ollama model: the model, context and how it answers (${size[0] < 600 ? 'phone' : 'desktop'})`, 'settings', {
    motion: 'reduce', path: `/bot/${BOT}/settings`, size: [size[0], size[1] * 3], trim: true,
    answer: { [`**/api/bot/${BOT}/provider`]: PROVIDER, [`**/api/bot/${BOT}/provider/models`]: MODELS },
    ready: `!!document.querySelector('[data-testid=provider-panel]') && document.body.innerText.includes('Reply tool, and its text when it forgets') && document.body.innerText.includes('installed at')`,
  })

export const scenes: Scene[] = [
  talk('speech-setup-missing-phone', MISSING, [390, 844]),
  talk('speech-setup-missing-desktop', MISSING, [1280, 800]),
  talk('speech-setup-working-phone', WORKING, [390, 844]),
  talk('speech-setup-failed-phone', FAILED, [390, 844]),
  talk('speech-setup-by-hand-phone', BY_HAND, [390, 844]),
  ollama('provider-ollama-phone', [390, 844]),
  ollama('provider-ollama-desktop', [1280, 800]),
]
