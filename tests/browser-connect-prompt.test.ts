// Claude Code's startup offer to use the person's own Chrome must never leave a bot waiting:
// new bots launch with --no-chrome, and if the question shows anyway it is answered No.
import { describe, expect, test } from 'bun:test'
import { analyzePrompt, looksBlockedOnPrompt, safeAnswerKeys } from '../src/screen/prompt-detect.ts'
import { autoAcceptStartupPrompts, type StartupPane } from '../src/screen/startup-prompts.ts'
import { renderBotEnvScaffold } from '../src/agents/declaration.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'

// Invented, in the shape of Claude Code's numbered dialogs.
const OFFER = [
  ' Claude in Chrome',
  '',
  ' Do you want to use your connected browser (Claude in Chrome) in this session?',
  '',
  ' ❯ 1. Yes, connect to my browser',
  '   2. No, do not use the browser',
  '',
  ' Enter to select · Esc to cancel',
].join('\n')
const OFFER_NO_FIRST = OFFER.replace('❯ 1. Yes, connect to my browser', '  1. Yes, connect to my browser').replace('   2. No', ' ❯ 2. No')
const UNKNOWN_MENU = [' Some new question?', ' ❯ 1. Maybe', '   2. Later', ' Enter to select · Esc to cancel'].join('\n')
const TARGET = { botDir: '/srv/helperbot', botCmd: 'claude', tmuxSession: 'helperbot' }

describe('the browser offer', () => {
  test('is seen as a blocking question of its own kind', () => {
    expect(looksBlockedOnPrompt(OFFER)).toBe(true)
    expect(analyzePrompt(OFFER)).toMatchObject({ blocked: true, kind: 'browser-connect' })
  })
  test('the safe answer is Down to "No", then Enter; never Yes', () => {
    expect(safeAnswerKeys(OFFER)).toEqual(['Down', 'Enter'])
    expect(safeAnswerKeys(OFFER_NO_FIRST)).toEqual(['Enter'])
    expect(safeAnswerKeys(UNKNOWN_MENU)).toBeNull()
  })
  test('the startup poller sends the safe keys', async () => {
    const keys: string[] = []
    let open = true
    const io: StartupPane = { capture: async () => (open ? OFFER : '❯ \n'), sendKey: async k => { keys.push(k); if (k === 'Enter') open = false }, alive: () => true, sleep: async () => {} }
    await autoAcceptStartupPrompts(TARGET, async () => {}, io, { polls: 4 })
    expect(keys).toEqual(['Down', 'Enter'])
  })
})

describe('an unknown blocking menu', () => {
  test('is seen as blocked, presses nothing, and tells the owner', async () => {
    expect(looksBlockedOnPrompt(UNKNOWN_MENU)).toBe(true)
    const keys: string[] = []
    const told: string[] = []
    const io: StartupPane = { capture: async () => UNKNOWN_MENU, sendKey: async k => void keys.push(k), alive: () => true, sleep: async () => {} }
    await autoAcceptStartupPrompts(TARGET, async () => {}, io, { polls: 3, onUnanswered: async p => void told.push(p.kind) })
    expect(keys).toEqual([])
    expect(told).toEqual(['unknown'])
  })
})

describe('the launch command', () => {
  test('a new bot is started with --no-chrome', () => {
    expect(parseEnvFile(renderBotEnvScaffold('helperbot', { dir: '/srv/helperbot' })).BOT_CMD).toContain(' --no-chrome')
  })
})
