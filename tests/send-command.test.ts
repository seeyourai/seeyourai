// The refusal cases matter more than the happy path here: these agents run with
// --dangerously-skip-permissions, so a command typed into a permission dialog is
// an unreviewed yes.

import { test, expect } from 'bun:test'
import { normalizeCommand, decideSend } from '../src/screen/send-command.ts'
import { showsTurn } from '../src/screen/turn-lines.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'

// Captured with escapes, as the dashboard captures it: only the empty input box lets it type.
const IDLE = CLAUDE_CODE_SCREENS.idle
const BUSY = CLAUDE_CODE_SCREENS.busy

test('accepts a bare name, a slashed name, and passes args through', () => {
  expect(normalizeCommand('clear')).toEqual({ ok: true, text: '/clear' })
  expect(normalizeCommand('  /clear  ')).toEqual({ ok: true, text: '/clear' })
  expect(normalizeCommand('/compact focus on the config work'))
    .toEqual({ ok: true, text: '/compact focus on the config work' })
})

test('accepts plugin-namespaced commands', () => {
  expect(normalizeCommand('/telegram:access')).toEqual({ ok: true, text: '/telegram:access' })
})

test('rejects empty, multi-line, and metacharacter-bearing command names', () => {
  expect(normalizeCommand('   ').ok).toBe(false)
  expect(normalizeCommand('/clear\n/compact').ok).toBe(false)
  expect(normalizeCommand('/clear;rm -rf ~').ok).toBe(false)
  expect(normalizeCommand('/$(whoami)').ok).toBe(false)
})

test('refuses while the pane is blocked on a permission prompt', () => {
  const pane = 'Do you want to proceed?\n 1. Yes\n 2. No\nEnter to confirm'
  const d = decideSend({ raw: '/clear', pane, running: true })
  expect(d.send).toBe(false)
  expect(d).toMatchObject({ reason: 'blocked' })
})

// Mid-turn is a timing problem, not a safety one: Claude Code parks keystrokes
// that arrive during a turn in the input box, so the command runs as the next
// message instead of being lost. Callers that need now-or-never opt out.
test('queues while the pane is mid-turn', () => {
  const d = decideSend({ raw: '/clear', pane: BUSY, running: true })
  expect(d).toEqual({ send: true, text: '/clear', queued: true })
})

test('refuses mid-turn when the caller asked for now-or-never', () => {
  const d = decideSend({ raw: '/clear', pane: BUSY, running: true, whenBusy: 'refuse' })
  expect(d).toMatchObject({ send: false, reason: 'busy' })
})

// The safety refusal is NOT opt-out-able: a permission dialog reads Enter as a
// yes, so queueing must not reach it even when the operator asked to queue.
test('refuses a blocked pane even in queue mode', () => {
  const pane = 'Do you want to proceed?\n 1. Yes\n 2. No\nEnter to confirm'
  expect(decideSend({ raw: '/clear', pane, running: true, whenBusy: 'queue' }))
    .toMatchObject({ send: false, reason: 'blocked' })
})

test('refuses when the pane cannot be read — cannot look is not permission to act', () => {
  expect(decideSend({ raw: '/clear', pane: null, running: true })).toMatchObject({ send: false, reason: 'busy' })
})

test('refuses when the bot has no session', () => {
  expect(decideSend({ raw: '/clear', pane: IDLE, running: false }))
    .toMatchObject({ send: false, reason: 'not-running' })
})

test('validates the command before looking at the pane, so bad input fails the same way always', () => {
  expect(decideSend({ raw: '/$(whoami)', pane: null, running: false })).toMatchObject({ reason: 'invalid' })
})

// Documents a deliberate limit of the charset check: "rm" is a legal command
// NAME, so `/rm -rf /` normalizes fine. That is safe, and the reason is worth
// pinning down — the text is typed into Claude Code's input box, not a shell,
// and tmux send-keys is invoked with `-l` and an argv array, so nothing here
// reaches a shell or gets read as a tmux key name. An unknown slash command is
// inert in the REPL. The charset check exists to keep control characters out,
// not to police which commands exist.
test('a legal-looking name with shell-ish args is accepted but goes nowhere dangerous', () => {
  expect(normalizeCommand('rm -rf /')).toEqual({ ok: true, text: '/rm -rf /' })
})

test('sends on an idle pane', () => {
  expect(decideSend({ raw: 'clear', pane: IDLE, running: true }))
    .toEqual({ send: true, text: '/clear', queued: false })
})

test('showsTurn without the spinner keys off the interrupt hint Claude Code shows mid-turn', () => {
  expect(showsTurn('… (esc to interrupt)', { spinner: false })).toBe(true)
  expect(showsTurn(IDLE, { spinner: false })).toBe(false)
})
