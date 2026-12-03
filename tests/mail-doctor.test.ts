// The doctor's verdict logic is the heart of the health check. Two hard-won
// design lessons it encodes:
//   1. Prove delivery with a POSITIVE, cooperation-free witness — the session
//      TRANSCRIPT, where an injected message provably lands — not by demanding an
//      ack (which fights the channel's own don't-auto-acknowledge rule) and not
//      by interpreting silence (the first cut failed bots for staying quiet after
//      being told to).
//   2. Only assert "swallowed" from CONFIG (no channel flag ⇒ physically can't
//      inject). Transcript/pane silence must never cry wolf on a healthy bot.
import { test, expect, describe } from 'bun:test'
import { classifyProbe, cmdLoadsMailChannel, paneHasPendingInput, formatDoctor, type DoctorResult } from '../src/commands/mail-doctor.ts'

const base = { running: true, channel: true, presenceFresh: true, drained: true, injected: false, busy: false }

describe('cmdLoadsMailChannel — the reliable swallow predictor', () => {
  test('flag with mail directly after it', () => {
    expect(cmdLoadsMailChannel('claude --dangerously-load-development-channels server:mail --model x')).toBe(true)
  })
  test('flag with mail among several servers', () => {
    expect(cmdLoadsMailChannel('claude --dangerously-load-development-channels server:mail server:web --chrome')).toBe(true)
  })
  test('flag but a DIFFERENT server (no mail) → not a channel', () => {
    expect(cmdLoadsMailChannel('claude --dangerously-load-development-channels server:web')).toBe(false)
  })
  test('no flag at all (plain .mcp.json tool-server load) → swallows', () => {
    expect(cmdLoadsMailChannel('claude --dangerously-skip-permissions --model x')).toBe(false)
  })
})

describe('classifyProbe', () => {
  test('INJECTED (seen in transcript) → ok, real-time PROVEN', () => {
    const r = classifyProbe({ ...base, injected: true })
    expect(r.verdict).toBe('ok')
    expect(r.detail).toContain('PROVEN')
  })

  test('injection beats a not-yet-drained view (transcript is definitive)', () => {
    expect(classifyProbe({ ...base, injected: true, drained: false }).verdict).toBe('ok')
  })

  test('NO channel flag + drains → swallowed (config-certain: the testbot case)', () => {
    const r = classifyProbe({ ...base, channel: false })
    expect(r.verdict).toBe('swallowed')
    expect(r.detail).toContain('TOOL SERVER')
  })

  test('channel + drained + not injected + idle → unconfirmed, NOT swallowed (never cry wolf)', () => {
    // The exact false positive we killed: a healthy channel bot that drained the
    // probe but whose injection we could not witness in the window.
    const r = classifyProbe({ ...base, injected: false, busy: false })
    expect(r.verdict).toBe('unconfirmed')
    expect(r.detail).toContain('peek')
  })

  test('channel + drained + not injected + BUSY → ok-queued (turn-gated, honest)', () => {
    const r = classifyProbe({ ...base, busy: true })
    expect(r.verdict).toBe('ok-queued')
    expect(r.detail).toContain('turn boundary')
  })

  test('channel + drained + not injected + PENDING INPUT → ok-queued (parked at keyboard, named)', () => {
    const r = classifyProbe({ ...base, busy: false, pendingInput: true })
    expect(r.verdict).toBe('ok-queued')
    expect(r.detail).toContain('UNSUBMITTED')
  })

  test('channel flag but probe does NOT drain + fresh reader → not-draining', () => {
    expect(classifyProbe({ ...base, drained: false, presenceFresh: true }).verdict).toBe('not-draining')
  })

  test('channel flag, no drain, no heartbeat → no-reader', () => {
    expect(classifyProbe({ ...base, drained: false, presenceFresh: false }).verdict).toBe('no-reader')
  })

  test('no live session → not-running', () => {
    expect(classifyProbe({ ...base, running: false }).verdict).toBe('not-running')
  })
})

describe('paneHasPendingInput — is the agent parked on unsubmitted text?', () => {
  const withFooter = (promptLine: string) =>
    ['⏺ some earlier output', '  more output', promptLine, '────────────────────────────', '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents'].join('\n')

  test('a non-empty prompt line above the footer → pending', () => {
    expect(paneHasPendingInput(withFooter('❯ check the build for alpha and beta'))).toBe(true)
  })
  test('an empty prompt (just the caret) → not pending', () => {
    expect(paneHasPendingInput(withFooter('❯ '))).toBe(false)
  })
  test('a plain > prompt with text also counts', () => {
    expect(paneHasPendingInput(withFooter('> the retry delay is way too short'))).toBe(true)
  })
  test('no prompt/footer at all → not pending (never a false alarm)', () => {
    expect(paneHasPendingInput('just\nsome\ntranscript\ntext')).toBe(false)
  })
})

describe('formatDoctor', () => {
  test('headline latency is the injection when present, attributed', () => {
    const results: DoctorResult[] = [
      { bot: 'alphabot', verdict: 'ok', channel: true, drainMs: 300, injectMs: 2100, injectedVia: 'transcript', busy: false, ownership: 'owned', detail: 'proven' },
      { bot: 'testbot', verdict: 'swallowed', channel: false, drainMs: 300, injectMs: null, injectedVia: null, busy: false, ownership: 'owned', detail: 'tool server' },
    ]
    const out = formatDoctor(results)
    expect(out).toContain('✅ alphabot')
    expect(out).toContain('in-session in 2.1s')
    expect(out).toContain('❌ testbot')
    expect(out).toContain('swallowed')
  })

  test('labels a pane-sourced latency as such (transcript was unavailable)', () => {
    const results: DoctorResult[] = [
      { bot: 'b', verdict: 'ok', channel: true, drainMs: 300, injectMs: 1200, injectedVia: 'pane', busy: false, ownership: 'owned', detail: 'proven' },
    ]
    expect(formatDoctor(results)).toContain('via pane')
  })
})
