// Prompt detection is safety-critical: answering sends keys into an agent with
// shell access, so the KIND (a desktop-control grant vs a folder-trust) and the
// options must be identified correctly, and a non-prompt must never read as one.
import { test, expect, describe } from 'bun:test'
import { analyzePrompt, parsePromptOptions, looksBlockedOnPrompt, inputBoxState } from '../src/screen/prompt-detect.ts'

const FOLDER_TRUST = `
Do you trust the files in this folder?
~/Development/my-bots/alphabot
❯ 1. Yes, I trust this folder
  2. No, exit
Enter to confirm · Esc to cancel`

const DEV_CHANNELS = `
WARNING: Loading development channels
server:mail will inject messages into this session
❯ 1. Yes, proceed
  2. No
Enter to confirm`

const COMPUTER_USE = `
computer-use wants to request_access to control your computer
This grants desktop control (mouse, keyboard, screen).
❯ 1. Allow
  2. Deny
Enter to confirm`

const TOOL_PERM = `
Bash(rm -rf build/)
Do you want to proceed?
❯ 1. Yes
  2. Yes, and don't ask again this session
  3. No, and tell Claude what to do differently`

const FEEDBACK = `
● How is Claude doing this session? (optional)
  1: Bad    2: Fine   3: Good   0: Dismiss`

const IDLE = `
⏺ Done. Heartbeat logged.
❯
  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents`

describe('analyzePrompt — kind + risk', () => {
  test('folder-trust', () => {
    const p = analyzePrompt(FOLDER_TRUST)
    expect(p.blocked).toBe(true)
    expect(p.kind).toBe('folder-trust')
    expect(p.options).toEqual([{ key: '1', label: 'Yes, I trust this folder' }, { key: '2', label: 'No, exit' }])
  })
  test('dev-channels', () => {
    expect(analyzePrompt(DEV_CHANNELS).kind).toBe('dev-channels')
  })
  test('computer-use access is flagged HIGH RISK', () => {
    const p = analyzePrompt(COMPUTER_USE)
    expect(p.kind).toBe('computer-use-access')
    expect(p.summary).toContain('HIGH RISK')
    expect(p.summary.toUpperCase()).toContain('DESKTOP')
  })
  test('tool-permission with three options', () => {
    const p = analyzePrompt(TOOL_PERM)
    expect(p.kind).toBe('tool-permission')
    expect(p.options.map(o => o.key)).toEqual(['1', '2', '3'])
    expect(p.options[0]!.label).toBe('Yes')
  })
  test('feedback prompt parses inline colon options', () => {
    const p = analyzePrompt(FEEDBACK)
    expect(p.kind).toBe('feedback')
    expect(p.options.map(o => o.key)).toEqual(['1', '2', '3', '0'])
    expect(p.options.find(o => o.key === '2')!.label).toBe('Fine')
  })
})

describe('analyzePrompt — negative', () => {
  test('an idle pane is NOT a prompt (never send keys blind)', () => {
    const p = analyzePrompt(IDLE)
    expect(p.blocked).toBe(false)
    expect(looksBlockedOnPrompt(IDLE)).toBe(false)
    expect(p.options).toEqual([])
  })
  test('a plain working pane is not blocked', () => {
    expect(looksBlockedOnPrompt('Whatchamacalliting… (8m · ↓ 31k tokens)\n  esc to interrupt')).toBe(false)
  })
})

describe('parsePromptOptions', () => {
  test('handles the selection arrow and both . and ) separators', () => {
    expect(parsePromptOptions('❯ 1. A\n  2) B')).toEqual([{ key: '1', label: 'A' }, { key: '2', label: 'B' }])
  })
  test('the quote includes the prompt text', () => {
    expect(analyzePrompt(TOOL_PERM).quote).toContain('Do you want to proceed?')
  })
})

// Frames from a real Claude Code 2.1 pane (`tmux capture-pane -p -e`).
describe('inputBoxState', () => {
  const rule = `\x1b[38;5;244m${'─'.repeat(100)}`
  const frame = (box: string, footer = '\x1b[39m  ⏸ manual mode on · ? for shortcuts', above = '⏺ Reply 8. Do you want to proceed?\n✻ Crunched for 0s · done 9:34 PM') =>
    [above, '', rule, box, rule, footer, '', ''].join('\n')

  test.each([
    ['idle', frame('\x1b[39m❯\u00a0\x1b[7m \x1b[0m')],
    ['busy', frame('\x1b[39m❯\u00a0\x1b[7m \x1b[0m', '  ⏸ manual mode on · esc to interrupt')],
    ['a dim placeholder under the cursor', frame('\x1b[38;5;246m❯\u00a0\x1b[7m\x1b[39mP\x1b[0;2mress up to edit queued messages\x1b[0m')],
    ['a dim placeholder', frame('\x1b[39m❯\u00a0\x1b[2mAsk anything\x1b[0m')],
    ['a grey 256-colour prompt suggestion', frame('\x1b[39m❯\u00a0\x1b[38;5;246mjust get it merged, follow-ups later\x1b[0m')],
    // Claude Code 2.1.348's real prompt suggestion line (dim, no cursor cell), under its real footer.
    ['a real prompt suggestion (Claude Code 2.1.348)', frame('\x1b[39m❯\u00a0\x1b[2mlist three vegetables, one per line\x1b[0m', '\x1b[39m  \x1b[38;5;220m⏵⏵ auto mode on\x1b[38;5;248m (shift+tab to cycle)\x1b[39m')],
    ['a grey 256-colour 8', frame('❯\u00a0\x1b[38;5;8mjust get it merged\x1b[0m')],
    ['a grey SGR 90 suggestion', frame('❯\u00a0\x1b[90mjust get it merged\x1b[0m')],
    ['a grey true-colour prompt suggestion', frame('❯\u00a0\x1b[38;2;136;136;136mjust get it merged, follow-ups later\x1b[0m')],
    ['an inverse cursor letter and a grey rest', frame('❯\u00a0\x1b[7mj\x1b[0;38;5;246must get it merged\x1b[0m')],
    ['a narrow pane', [`${'─'.repeat(40)}`, '❯\u00a0', `${'─'.repeat(40)}`, '  ⏸ manual mode on · ? for shortcuts …'].join('\n')],
    // Claude Code 2.1.355 after Ctrl-J in an empty box, once and twice: rows with no words.
    ['a blank second row', frame('\x1b[38;5;248m❯\u00a0\x1b[39m\n')],
    ['two blank rows, the cursor in the last', frame('\x1b[39m❯\u00a0\n\n  \x1b[7m \x1b[0m')],
    ['a session name in the top rule', [`${'─'.repeat(40)} pip ──`, '❯\u00a0', '─'.repeat(45), '  ? for shortcuts'].join('\n')],
  ])('ready: %s', (_n, pane) => expect(inputBoxState(pane)).toBe('ready'))

  test.each([
    ['typed text', frame('\x1b[39m❯\u00a0hello draft\x1b[7m \x1b[0m')],
    ['a typed letter in a true colour with a 2 in it', frame('❯\u00a0\x1b[38;2;100;100;2my\x1b[0m')],
    ['one typed letter', frame('\x1b[39m❯\u00a0y\x1b[7m \x1b[0m')],
    ['several lines', frame('❯\u00a0one\n  two')],
    ['words under a blank row', frame('❯\u00a0\n  two')],
    ['words over a blank row', frame('❯\u00a0one\n')],
    ['blank rows with more out of view', ['⏺ ok', rule, '❯\u00a0', '', `─── \x1b[2m↓ 2 more\x1b[0m ${'─'.repeat(68)}`, '  ⏸ manual mode on'].join('\n')],
    ['shell mode with a blank row', frame('!\u00a0\n', '  ! for shell mode')],
    ['several grey lines', frame('❯\u00a0\x1b[90mone\x1b[0m\n  \x1b[90mtwo\x1b[0m')],
    ['typed text in the normal colour', frame('❯\u00a0\x1b[39mjust get it merged\x1b[7m \x1b[0m')],
    // A real typed line's colours (Claude Code 2.1.348): a grey ❯ on a grey background, the text itself in 231.
    ['a real typed draft (Claude Code 2.1.348)', frame('\x1b[38;5;248m\x1b[48;5;236m❯ \x1b[38;5;231mlist three fruits, one per line\x1b[39m')],
    ['a typed word after an underline colour with a 2 in it', frame('❯\u00a0\x1b[58;5;2mhello\x1b[0m')],
    ['typed text in a bright colour', frame('❯\u00a0\x1b[38;2;230;230;230mhello\x1b[0m')],
    ['one typed letter under the cursor', frame('❯\u00a0\x1b[7my\x1b[0m')],
    ['a slash command and its menu', frame('❯\u00a0/cl', undefined, '  ❯ /clear     Start a new session')],
    ['a draft taller than the box', ['⏺ ok', `─── \x1b[2m↑ 1 more\x1b[0m ${'─'.repeat(68)}`, '  xxxx', '  xxxx', '  </channel>\x1b[7m \x1b[0m', rule, '  ⏸ manual mode on'].join('\n')],
    ['shell mode', frame('!\u00a0\x1b[7m\x1b[39m \x1b[0m', '  ! for shell mode')],
  ])('draft: %s', (_n, pane) => expect(inputBoxState(pane)).toBe('draft'))

  test.each([
    ['a tool permission', ['  ⎿  $ touch x', rule, ' Bash command', ' touch x', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' Esc to cancel · Tab to amend'].join('\n')],
    ['a permission under an old frame of the box', [frame('❯\u00a0').trimEnd(), rule, ' Bash command', ' ❯ 1. Yes', '   2. No', ' Esc to cancel'].join('\n')],
    ['a question with options', ['☐ Pick', 'Which one?', '❯ 1. Alpha', '  2. Beta', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\n')],
    ['the bypass warning', [rule, ' WARNING: Claude Code running in Bypass Permissions mode', ' ❯ 1. No, exit', '   2. Yes, I accept', ' Enter to confirm · Esc to cancel'].join('\n')],
    ['a box left behind by a session that ended', `${frame('❯\u00a0').trimEnd()}\n[2030-01-01 00:00:00] agent exited with code 0`],
    ['a shell', '$ ls\nfoo\n❯ '],
    ['a box the model drew in its reply', ['⏺ look:', `  ${'─'.repeat(40)}`, '  ❯ ', `  ${'─'.repeat(40)}`, 'working'].join('\n')],
    ['nothing', ''],
  ])('absent: %s', (_n, pane) => expect(inputBoxState(pane)).toBe('absent'))
})
