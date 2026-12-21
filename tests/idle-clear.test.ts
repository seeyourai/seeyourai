import { describe, expect, test } from 'bun:test'
import { afterCompact, compactTokensOf, DEFAULT_COMPACT_TOKENS, decideClear, idleAction, idleFacts, type ClearDecision } from '../src/session/idle-clear.ts'
import { inboundMsOf } from '../src/lib/claude/inbound.ts'
import { assistantTurnFromRecord } from '../src/lib/claude/assistant-turn.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'

// Recorded screens, captured with escapes as idle-clear captures them: only the empty input box lets it type.
const IDLE_PANE = CLAUDE_CODE_SCREENS.idle
const BUSY_PANE = CLAUDE_CODE_SCREENS.busyFooter
const PROMPT_PANE = CLAUDE_CODE_SCREENS.toolPermission

const HOUR = 60 * 60 * 1000

describe('decideClear', () => {
  test('disabled when threshold is 0', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 99 * HOUR, thresholdMs: 0 }))
      .toEqual({ clear: false, reason: 'disabled' })
  })

  test('never clears while a turn is running', () => {
    expect(decideClear({ pane: BUSY_PANE, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'busy' })
  })

  // The important one: /clear typed into a numbered permission dialog would
  // ANSWER it, on an agent running --dangerously-skip-permissions.
  test('never clears while blocked on a prompt', () => {
    expect(decideClear({ pane: PROMPT_PANE, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'blocked' })
  })

  test('does not clear before the threshold', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 30 * 60 * 1000, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'not-idle-yet' })
  })

  test('clears when genuinely idle past the threshold', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: true, reason: 'idle', action: 'clear' })
  })

  test('an unreadable pane is treated as busy, not idle', () => {
    expect(decideClear({ pane: null, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'busy' })
  })
})

describe('a session already cleared is not cleared again', () => {
  const MIN = 60_000

  test('no turn since the last clear: already-clear, not idle', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }))
      .toEqual({ clear: false, reason: 'already-clear' })
  })

  test('the pane guards still come first', () => {
    expect(decideClear({ pane: PROMPT_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }).reason).toBe('blocked')
    expect(decideClear({ pane: BUSY_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }).reason).toBe('busy')
  })

  test('idleFacts: a turn newer than the clear is something to clear', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 20 * MIN, clearedMs: 5 * MIN }))
      .toEqual({ idleMs: 80 * MIN, turnSinceClear: true })
  })

  test('idleFacts: nothing since the clear', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 30 * MIN, lastTurnMs: 20 * MIN, clearedMs: 30 * MIN }))
      .toEqual({ idleMs: 70 * MIN, turnSinceClear: false })
  })

  test('idleFacts: a turn the minute screen missed still restarts the idle window', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 90 * MIN, clearedMs: null }).idleMs).toBe(10 * MIN)
  })

  test('idleFacts: no clear yet, or an unreadable transcript, clears as before', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 20 * MIN, clearedMs: null }).turnSinceClear).toBe(true)
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: null, clearedMs: 50 * MIN })).toEqual({ idleMs: 90 * MIN, turnSinceClear: true })
  })

  // A day of minute ticks on a bot nobody talks to, the way idleClear runs them: the clear
  // touches the marker and records itself. It used to be cleared every 30 minutes, all day.
  function quietDay(turns: number[], o: { remember: boolean }): number[] {
    const threshold = 30 * MIN
    let markerMs = 0
    let clearedMs: number | null = null
    const clears: number[] = []
    for (let now = MIN; now <= 24 * 60 * MIN; now += MIN) {
      const lastTurnMs = turns.filter(t => t <= now).at(-1) ?? null
      let d: ClearDecision = decideClear({ pane: IDLE_PANE, idleMs: now - markerMs, thresholdMs: threshold })
      if (d.clear) d = decideClear({ pane: IDLE_PANE, thresholdMs: threshold, ...idleFacts({ now, markerMs, lastTurnMs, clearedMs: o.remember ? clearedMs : null }) })
      if (!d.clear) continue
      clears.push(now / MIN)
      markerMs = now
      clearedMs = now
    }
    return clears
  }

  test('one clear per quiet spell, not one every threshold', () => {
    expect(quietDay([0], { remember: false }).length).toBe(48) // the old metronome
    expect(quietDay([0], { remember: true })).toEqual([30])
  })

  test('a later turn earns exactly one more clear, a threshold after it', () => {
    expect(quietDay([0, 600 * MIN], { remember: true })).toEqual([30, 630])
  })
})

describe('clear or compact, by the size of the context', () => {
  const MIN = 60_000

  test('under the threshold clears, at or over it compacts', () => {
    expect(idleAction(40_000)).toBe('clear')
    expect(idleAction(99_999)).toBe('clear')
    expect(idleAction(100_000)).toBe('compact')
    expect(idleAction(350_000)).toBe('compact')
  })

  test('an unknown size clears', () => {
    expect(idleAction(null)).toBe('clear')
    expect(idleAction(undefined)).toBe('clear')
    expect(idleAction(0)).toBe('clear')
  })

  test('IDLE_COMPACT_TOKENS moves the line; junk falls back to the default', () => {
    expect(idleAction(60_000, compactTokensOf('50000'))).toBe('compact')
    expect(idleAction(150_000, compactTokensOf('200000'))).toBe('clear')
    expect(compactTokensOf(undefined)).toBe(DEFAULT_COMPACT_TOKENS)
    expect(compactTokensOf('lots')).toBe(DEFAULT_COMPACT_TOKENS)
    expect(compactTokensOf('0')).toBe(DEFAULT_COMPACT_TOKENS)
  })

  test('the guards still come first: a big session on a prompt or mid-turn is left alone', () => {
    expect(decideClear({ pane: PROMPT_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR }).clear).toBe(false)
    expect(decideClear({ pane: BUSY_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR }).clear).toBe(false)
    // An already-emptied session is not compacted again either.
    expect(decideClear({ pane: IDLE_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }).reason).toBe('already-clear')
    expect(idleFacts({ now: 100 * MIN, markerMs: 30 * MIN, lastTurnMs: 20 * MIN, clearedMs: 30 * MIN }).turnSinceClear).toBe(false)
  })
})

describe('the context size comes from the newest turn', () => {
  const turn = (usage: unknown, extra: object = {}) =>
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-11T12:00:00Z', message: { content: [{ type: 'text', text: 'ok' }], usage }, ...extra })

  test('input + cache read + cache write', () => {
    const t = assistantTurnFromRecord(JSON.parse(turn({ input_tokens: 5, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 20_000, output_tokens: 400 })))
    expect(t?.contextTokens).toBe(110_005)
  })

  test('no usage, or an error turn: unknown', () => {
    expect(assistantTurnFromRecord(JSON.parse(turn(undefined)))?.contextTokens).toBeUndefined()
    expect(assistantTurnFromRecord(JSON.parse(turn({ input_tokens: 0 })))?.contextTokens).toBeUndefined()
    expect(assistantTurnFromRecord(JSON.parse(turn({ input_tokens: 9000 }, { error: 'rate_limit' })))?.contextTokens).toBeUndefined()
  })
})

describe('after a compact, its own records are not activity', () => {
  const MIN = 60_000
  const at = (m: number) => new Date(m * MIN).toISOString()
  const user = (m: number, content: unknown, extra: object = {}) => ({ type: 'user', timestamp: at(m), message: { content }, ...extra })

  test('what counts as a real inbound message', () => {
    expect(inboundMsOf(user(5, 'hello'))).toBe(5 * MIN)
    expect(inboundMsOf(user(5, '<channel source="web">hi</channel>', { isMeta: true }))).toBe(5 * MIN) // channel mail is isMeta
    expect(inboundMsOf(user(5, 'summary', { isCompactSummary: true }))).toBeNull()
    expect(inboundMsOf(user(5, '<command-name>/compact</command-name>'))).toBeNull()
    expect(inboundMsOf(user(5, '<local-command-stdout>Compacted</local-command-stdout>'))).toBeNull()
    expect(inboundMsOf(user(5, [{ type: 'tool_result', content: 'x' }]))).toBeNull()
    expect(inboundMsOf({ type: 'assistant', timestamp: at(5), message: { content: 'x' } })).toBeNull()
  })

  test('no real message since the compact: its assistant record and big usage are ignored', () => {
    expect(afterCompact({ clearedMs: 100 * MIN, inboundMs: 40 * MIN, turnMs: 101 * MIN, tokens: 180_000 }))
      .toEqual({ turnSinceClear: false, lastTurnMs: null, tokens: null })
    expect(afterCompact({ clearedMs: 100 * MIN, inboundMs: null, turnMs: 101 * MIN, tokens: 180_000 }).turnSinceClear).toBe(false)
  })

  test('a real message re-arms it; the size counts only once the agent has answered it', () => {
    expect(afterCompact({ clearedMs: 100 * MIN, inboundMs: 130 * MIN, turnMs: 101 * MIN, tokens: 180_000 }))
      .toEqual({ turnSinceClear: true, lastTurnMs: 130 * MIN, tokens: null })
    expect(afterCompact({ clearedMs: 100 * MIN, inboundMs: 130 * MIN, turnMs: 131 * MIN, tokens: 150_000 }))
      .toEqual({ turnSinceClear: true, lastTurnMs: 131 * MIN, tokens: 150_000 })
  })

  // The idle check once a minute, as idleClear runs it, on an agent that is then left alone.
  function day(messages: number[]): { at: number; action: string }[] {
    const threshold = 30 * MIN
    const PANE = CLAUDE_CODE_SCREENS.idle
    let marker = 0
    let cleared: { ms: number; action: 'clear' | 'compact' } | null = null
    const fired: { at: number; action: string }[] = []
    for (let now = MIN; now <= 600 * MIN; now += MIN) {
      const inbound = messages.filter(m => m * MIN <= now).at(-1) ?? null
      // The agent answers each message with a 200k-token turn; a compact adds an assistant record of the same size.
      const replyTurn = inbound === null ? null : inbound * MIN + 1000
      const compactTurn = cleared?.action === 'compact' ? cleared.ms + 5000 : null
      let turnMs = Math.max(replyTurn ?? 0, compactTurn ?? 0) || null
      let quiet = false
      let tokens: number | null = turnMs === null ? null : 200_000
      let lastTurn = turnMs
      if (cleared?.action === 'compact') {
        const a = afterCompact({ clearedMs: cleared.ms, inboundMs: inbound === null ? null : inbound * MIN, turnMs, tokens })
        lastTurn = a.lastTurnMs; tokens = a.tokens
        if (!a.turnSinceClear) { turnMs = null }
        quiet = !a.turnSinceClear
      }
      let d: ClearDecision = decideClear({ pane: PANE, idleMs: now - marker, thresholdMs: threshold })
      if (d.clear) {
        const f = idleFacts({ now, markerMs: marker, lastTurnMs: lastTurn, clearedMs: cleared?.ms ?? null })
        d = decideClear({ pane: PANE, thresholdMs: threshold, ...f, ...(quiet ? { turnSinceClear: false } : {}) })
      }
      if (!d.clear) continue
      const action = idleAction(tokens)
      fired.push({ at: now / MIN, action })
      marker = now
      cleared = { ms: now, action }
    }
    return fired
  }

  test('compact fires once, then a quiet agent is left alone; a new message re-arms it', () => {
    expect(day([0])).toEqual([{ at: 31, action: 'compact' }])
    expect(day([0, 300])).toEqual([{ at: 31, action: 'compact' }, { at: 331, action: 'compact' }])
  })
})
