// The development-channels question can show long after a launch (a relaunch on a loaded
// machine): the poller keeps watching for it, and answers only that question.
import { describe, expect, test } from 'bun:test'
import { autoAcceptStartupPrompts, STARTUP_PROMPTS, type StartupPane } from '../src/commands/startup-prompts.ts'

// A capture of the dialog from a live agent (Claude Code, 2026-12): lowercase footer.
const REAL_DIALOG = ['  ❯ 1. I am using this for local development', '    2. Exit', '  enter to confirm · esc to cancel'].join('\n')
const DEV_PROMPT = [
  ' WARNING: Loading development channels',
  '',
  ' --dangerously-load-development-channels is for local channel development only.',
  '',
  ' ❯ 1. I am using this for local development',
  '   2. Exit',
  '',
  ' Enter to confirm · Esc to cancel',
].join('\n')
const PERMISSION = [' Do you want to run this command?', ' ❯ 1. Yes', '   2. No', ' Enter to select · Esc to cancel'].join('\n')
const TARGET = { botDir: '/srv/helperbot', botCmd: 'claude --dangerously-load-development-channels server:mail', tmuxSession: 'helperbot' }

/** A pane whose question appears at poll `at` (a fake clock: sleep counts polls, never waits). */
function pane(at: number, screen = DEV_PROMPT) {
  let polls = 0
  const keys: string[] = []
  let answered = false
  const io: StartupPane = {
    capture: async () => (answered ? '❯ \n' : polls >= at ? screen : 'starting…'),
    sendKey: async k => { keys.push(k); answered = true },
    alive: () => true,
    sleep: async () => void polls++,
  }
  return { io, keys }
}

const BASH_ECHO = [' Bash command', '', '   grep -rn "WARNING: Loading development channels" src', '', ' Do you want to proceed?', ' ❯ 1. Yes', "   2. Yes, and don't ask again", '   3. No', '', ' Enter to select · Esc to cancel'].join('\n')
const EDIT_ECHO = ['⏺ Read startup-prompts.ts', "  'WARNING: Loading development channels'", '', ' Edit file', ' Do you want to make this edit?', ' ❯ 1. Yes', '   2. No', ' Enter to select · Esc to cancel'].join('\n')

const LIVE_CAPTURE = [
  '─'.repeat(80),
  '  WARNING: Loading development channels',
  '  --dangerously-load-development-channels is for local channel development',
  '  only. Do not use this option to run channels you have downloaded off the',
  '  internet.',
  '  Please use --channels to run a list of approved channels.',
  '  Channels: plugin:telegram@claude-plugins-official, server:mail, server:web',
  '  ❯ 1. I am using this for local development',
  '    2. Exit',
  '  enter to confirm · esc to cancel',
].join('\n')

describe('a full pane capture of the live dialog', () => {
  const m = STARTUP_PROMPTS.find(p => p.name === 'development-channels')!.matches
  test('matches unpadded and padded to a 40-row pane with blank rows', () => {
    const above = 'launching: claude --channels …\ndelivery: channels\n'
    expect(m(LIVE_CAPTURE)).toBe(true)
    expect(m(`${above}${LIVE_CAPTURE}\n${'\n'.repeat(30)}`)).toBe(true)
    expect(m(`${LIVE_CAPTURE}\n${' \n'.repeat(30)}`)).toBe(true)
  })
  test('a padded pane is answered with one Enter', async () => {
    const { io, keys } = pane(1, `${LIVE_CAPTURE}\n${'\n'.repeat(30)}`)
    await autoAcceptStartupPrompts(TARGET, async () => {}, io, { polls: 6 })
    expect(keys).toEqual(['Enter'])
  })
})

describe('echoed warning text is never the dialog', () => {
  for (const [name, screen] of [['a Bash prompt', BASH_ECHO], ['an Edit prompt', EDIT_ECHO], ['an echoed line then the real wording', ` WARNING: Loading development channels quoted\n${PERMISSION}`]] as const) {
    test(`${name} gets no Enter`, async () => {
      expect(STARTUP_PROMPTS.find(p => p.name === 'development-channels')!.matches(screen)).toBe(false)
      const { io, keys } = pane(1, screen)
      await autoAcceptStartupPrompts(TARGET, async () => {}, io, { polls: 6 })
      expect(keys).toEqual([])
    })
  }
  test('the real dialog without its footer is not answered', () => {
    expect(STARTUP_PROMPTS.find(p => p.name === 'development-channels')!.matches(DEV_PROMPT.replace(' Enter to confirm · Esc to cancel', ''))).toBe(false)
  })
})

describe('the development-channels prompt', () => {
  test('is matched on the real capture (lowercase footer) and the capitalised one', () => {
    const m = STARTUP_PROMPTS.find(p => p.name === 'development-channels')!.matches
    const real = ` WARNING: Loading development channels\n\n${REAL_DIALOG}`
    expect(m(real)).toBe(true)
    expect(m(real.replace('enter to confirm', 'enter to select'))).toBe(false)
    expect(m(DEV_PROMPT)).toBe(true)
  })

  test('is matched on the current wording', () => {
    const m = STARTUP_PROMPTS.find(p => p.name === 'development-channels')!.matches
    expect(m(DEV_PROMPT)).toBe(true)
    // Scrolled text above a different prompt is not the question.
    expect(m(`${DEV_PROMPT}\n\n${PERMISSION}`)).toBe(false)
    expect(m(PERMISSION)).toBe(false)
  })

  test('is answered when it appears after the old 20-second budget', async () => {
    const { io, keys } = pane(150) // 75 seconds in
    const logged: string[] = []
    await autoAcceptStartupPrompts(TARGET, async l => void logged.push(l), io)
    expect(keys).toEqual(['Enter'])
    expect(logged.join('\n')).toContain('auto-accepted the development-channels prompt')
    expect(logged.join('\n')).not.toContain('gave up')
  })

  test('dev-channels words scrolled above a permission prompt get no Enter', async () => {
    const { io, keys } = pane(2, `${DEV_PROMPT}\n\n${PERMISSION}`)
    await autoAcceptStartupPrompts(TARGET, async () => {}, io, { polls: 10 })
    expect(keys).toEqual([])
  })

  test('a permission prompt is never answered, however long it sits', async () => {
    const { io, keys } = pane(5, PERMISSION)
    await autoAcceptStartupPrompts(TARGET, async () => {}, io)
    expect(keys).toEqual([])
  })

  test('gives up, loudly, only after the longer wait', async () => {
    const { io } = pane(10_000)
    const logged: string[] = []
    await autoAcceptStartupPrompts(TARGET, async l => void logged.push(l), io)
    expect(logged.join('\n')).toContain('gave up after 240x0.5s')
  })
})
