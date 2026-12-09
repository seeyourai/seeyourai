// Unit tests for the startup-prompt matchers the watchdog auto-accepts. The
// polling/tmux side is exercised manually against a real claude launch; here we
// pin the pure pane-matching logic against real captured dialog text so a
// wording change in Claude Code that breaks auto-accept fails loudly.
// (The trust-folder dialog has its own suite: trust-dialog.test.ts.)

import { describe, expect, test } from 'bun:test'
import { STARTUP_PROMPTS } from '../src/commands/startup-prompts.ts'

function prompt(name: string) {
  const p = STARTUP_PROMPTS.find(x => x.name === name)
  if (!p) throw new Error(`no such prompt: ${name}`)
  return p
}

// Verbatim from a real `claude --dangerously-skip-permissions` launch in a
// fresh bot directory (captured via tmux capture-pane).
const TRUST_PANE = `
────────────────────────────────────────────────
 Accessing workspace:
 /private/tmp/.../samplebot-run
 Quick safety check: Is this a project you created or one you trust? (Like your
 own code, a well-known open source project, or work from your team). If not,
 take a moment to review what's in this folder first.
 Claude Code'll be able to read, edit, and execute files here.
 ❯ 1. Yes, I trust this folder
   2. No, exit
 Enter to confirm · Esc to cancel
`

const DEV_CHANNELS_PANE = `
 WARNING: Loading development channels
 Channels: server:mail server:web
 --dangerously-load-development-channels is for local channel development only.
 ❯ 1. I am using this for local development
   2. Exit
 enter to confirm · esc to cancel
`

const READY_PANE = `
 ╭──────────────────────────────────────╮
 │ >                                    │
 ╰──────────────────────────────────────╯
 ? for shortcuts
`

describe('development-channels matcher', () => {
  const m = prompt('development-channels').matches
  test('matches the real dev-channels dialog', () => expect(m(DEV_CHANNELS_PANE)).toBe(true))
  test('does not match the trust dialog', () => expect(m(TRUST_PANE)).toBe(false))
  test('does not match a ready session', () => expect(m(READY_PANE)).toBe(false))
})

describe('warnIfMissing gating', () => {
  const dev = prompt('development-channels')
  const ctx = (botCmd: string) => ({ botCmd }) as any
  test('dev-channels warns only when the flag is set', () => {
    expect(dev.warnIfMissing(ctx('claude --dangerously-load-development-channels'))).toBe(true)
    expect(dev.warnIfMissing(ctx('claude'))).toBe(false)
  })
})

import { crashStreak, relaunchDelay, RELAUNCH_BASE_MS, RELAUNCH_MAX_MS, HEALTHY_UPTIME_MS } from '../src/commands/watchdog.ts'

describe('relaunchDelay (crash-loop backoff)', () => {
  test('a healthy-length session relaunches at the base delay and resets the counter', () => {
    // Even after prior fast exits, a long run means the agent is fine again.
    const d = relaunchDelay(HEALTHY_UPTIME_MS + 5_000, 4)
    expect(d.delayMs).toBe(RELAUNCH_BASE_MS)
    expect(d.fastExits).toBe(0)
  })

  test('consecutive fast exits back off exponentially, capped at the max', () => {
    let fastExits = 0
    const delays: number[] = []
    for (let i = 0; i < 8; i++) {
      const d = relaunchDelay(1_000, fastExits) // exited after ~1s each time
      fastExits = d.fastExits
      delays.push(d.delayMs)
    }
    // 2s, 4s, 8s, 16s, 32s, then capped at 60s.
    expect(delays.slice(0, 5)).toEqual([2000, 4000, 8000, 16000, 32000])
    expect(delays.slice(5)).toEqual([RELAUNCH_MAX_MS, RELAUNCH_MAX_MS, RELAUNCH_MAX_MS])
    expect(fastExits).toBe(8)
  })

  test('a single fast exit after a healthy run only bumps to the base*2, not the whole ladder', () => {
    const d = relaunchDelay(2_000, 0)
    expect(d.fastExits).toBe(1)
    expect(d.delayMs).toBe(RELAUNCH_BASE_MS) // 2000 * 2^0
  })
})

describe('crashStreak (what the crash-loop alert counts)', () => {
  test('only fast exits of an agent that ran; a launch that started none neither counts nor ends it', () => {
    let crashes = 0
    let fast = 0
    const seen: number[] = []
    for (const [ranForMs, ran] of [[1_000, false], [1_000, false], [1_000, false], [1_000, true], [1_000, true], [1_000, false], [1_000, true]] as const) {
      fast = relaunchDelay(ranForMs, fast).fastExits
      crashes = crashStreak(crashes, fast, ran)
      seen.push(crashes)
    }
    expect(seen).toEqual([0, 0, 0, 1, 2, 2, 3])
    expect(crashStreak(3, relaunchDelay(HEALTHY_UPTIME_MS, 7).fastExits, true)).toBe(0) // a healthy run ends it
  })
})
