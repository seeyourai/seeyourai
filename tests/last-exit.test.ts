import { describe, expect, test } from 'bun:test'
import { CRASH_ALERT_AT, crashLoopAlert, exitLine, exitsIn, lastWords, NO_AGENT } from '../src/lib/bot/last-exit.ts'

const rule = '─'.repeat(40)

describe('its last words', () => {
  test('the last lines that say something, without the frame, the watchdog or escapes', () => {
    const screen = [
      '[2026-01-01 10:00:00] launching: claude',
      '\x1b[1mWelcome to Claude Code\x1b[0m',
      `╭${rule}╮`,
      '│ Not logged in · Please run /login │',
      `╰${rule}╯`,
      '',
      '❯ ',
      '[2026-01-01 10:00:02] fast exit',
    ].join('\n')
    expect(lastWords(screen)).toBe('Welcome to Claude Code / Not logged in · Please run /login')
    expect(lastWords(screen, 1)).toBe('Not logged in · Please run /login')
  })
  test('nothing worth quoting: null', () => {
    for (const s of [null, undefined, '', '\n\n', `${rule}\n❯ \n${rule}`, '[2026-01-01 10:00:00] launching: claude', 'Resume this session with:\n']) expect(lastWords(s)).toBeNull()
  })
  test('long words are cut from the front, so the end (the reason) stays', () => {
    const said = lastWords(`${'word '.repeat(100)}\nError: the real reason`)!
    expect(said.length).toBeLessThanOrEqual(240)
    expect(said).toStartWith('…')
    expect(said).toEndWith('Error: the real reason')
  })
})

describe('the log line', () => {
  test('says the code, and the words when there are some; reads back the same', () => {
    expect(exitLine(1, null)).toBe('agent exited with code 1')
    expect(exitLine(1, 'boom')).toBe('agent exited with code 1 — on its screen: boom')
    const log = ['[t] launching: c', `[t] ${exitLine(1, 'first')}`, '[t] launching: c', `[t] ${exitLine(2, 'Not logged in · Please run /login')}`].join('\n')
    expect(exitsIn(log)).toEqual({ codes: ['1', '2'], said: 'Not logged in · Please run /login' })
  })
  test('the words are the LAST exit\'s, never an older one\'s', () => {
    expect(exitsIn(`${exitLine(1, 'old reason')}\n${exitLine(1, null)}`)).toEqual({ codes: ['1', '1'], said: null })
    expect(exitsIn('nothing exited')).toEqual({ codes: [], said: null })
  })
  test('a launch that started no agent since: no exit is why it is down now', () => {
    const log = [`[t] ${exitLine(1, 'Error: an old reason')}`, `[t] agent exited after 2.0s (fast exit #1) — backing off 2s before relaunch`, '[t] BOT_PROVIDER_MODEL is required', `[t] ${NO_AGENT} (try #2) — backing off 4s before relaunch`].join('\n')
    expect(exitsIn(log)).toEqual({ codes: [], said: null })
    expect(exitsIn(`${log}\n[t] launching: c\n[t] ${exitLine(3, 'new')}`)).toEqual({ codes: ['3'], said: 'new' })
  })
})

describe('the crash-loop alert', () => {
  test('once a streak, quoting what it said', () => {
    for (const n of [1, 2, CRASH_ALERT_AT + 1, 10]) expect(crashLoopAlert('helperbot', n, 'boom')).toBeNull()
    const a = crashLoopAlert('helperbot', CRASH_ALERT_AT, 'Error: bad flag --x')!
    expect(a).toContain('helperbot')
    expect(a).toContain('It said: "Error: bad flag --x".')
    expect(a).toContain('seeyourai agent restart helperbot')
    expect(a).not.toContain('claude auth login')
  })
  test('not signed in: the one sign-in instruction', () => {
    const a = crashLoopAlert('helperbot', CRASH_ALERT_AT, 'Not logged in · Please run /login')!
    expect(a).toContain('Claude is not signed in')
    expect(a).toContain('claude auth login')
  })
  test('nothing on its screen: where to look instead', () => {
    expect(crashLoopAlert('helperbot', CRASH_ALERT_AT, null)).toContain('seeyourai agent logs helperbot')
  })
})
