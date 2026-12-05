// Mailbox OWNERSHIP — the invariant that catches a foreign reader:
//
//     mail/<bot>/presence.json must name a live descendant of the bot's own
//     tmux session.
//
// The failure it exists for is a reader that is alive and draining but belongs
// to a DEAD session (an orphaned mail server, reparented to launchd). It
// claims mail — the inbox -> seen rename IS the delivered receipt — and delivers
// it nowhere, so liveness checks, process counts and "is a reader running?" all
// pass while mail is destroyed.
//
// Two properties these tests pin down:
//   1. `foreign` must be UNAMBIGUOUS — it is the one verdict that accuses, so
//      anything we cannot establish degrades to `undetermined`, never to blame.
//   2. Ancestry must terminate on a corrupt or racing process table. A health
//      check that can hang is worse than no health check.
import { test, expect, describe } from 'bun:test'
import { classifyOwnership } from '../src/lib/channels/mail-ownership.ts'
import { isDescendantOf } from '../src/lib/system/proc.ts'
import { classifyProbe } from '../src/commands/mail-doctor.ts'
import { logKey, logLine, mailOwnershipCheck, shouldAlert, shouldLog } from '../src/commands/mail-ownership-check.ts'
import type { BotContext } from '../src/lib/bot/config.ts'

// pane 100 -> watchdog 200 -> claude 300 -> mail server 400; orphan 900 -> init
const PARENTS = new Map<number, number>([[100, 1], [200, 100], [300, 200], [400, 300], [900, 1]])
const SESSION = new Set([100])

describe('isDescendantOf', () => {
  test("a bot's own mail server is a descendant of its pane", () => {
    expect(isDescendantOf(400, SESSION, PARENTS)).toBe(true)
  })

  test('an orphan reparented to init is NOT — this is the whole detection', () => {
    expect(isDescendantOf(900, SESSION, PARENTS)).toBe(false)
  })

  test('a pid absent from the table is not a descendant', () => {
    expect(isDescendantOf(777, SESSION, PARENTS)).toBe(false)
  })

  test('a cyclic parent chain terminates instead of hanging', () => {
    expect(isDescendantOf(10, new Set([99]), new Map([[10, 11], [11, 10]]))).toBe(false)
  })

  test('a chain longer than maxDepth terminates', () => {
    const deep = new Map<number, number>()
    for (let i = 2; i < 500; i++) deep.set(i, i + 1)
    expect(isDescendantOf(2, new Set([499]), deep)).toBe(false)
  })
})

describe('classifyOwnership', () => {
  const facts = {
    hasPresence: true, pid: 400, readerAlive: true,
    sessionKnown: true, ownedBySession: true, ageMs: 5_000,
  }

  test('live reader inside the session → owned', () => {
    expect(classifyOwnership(facts).verdict).toBe('owned')
  })

  test('THE BUG: a live reader outside the session → foreign', () => {
    const r = classifyOwnership({ ...facts, pid: 900, ownedBySession: false })
    expect(r.verdict).toBe('foreign')
    // The verdict is only actionable if it names the pid to go kill.
    expect(r.detail).toContain('900')
  })

  test('presence names a dead pid → dead-reader, not foreign', () => {
    expect(classifyOwnership({ ...facts, readerAlive: false, ownedBySession: false }).verdict).toBe('dead-reader')
  })

  test('no presence file → no-presence', () => {
    expect(classifyOwnership({ ...facts, hasPresence: false, pid: null, readerAlive: false, ownedBySession: false }).verdict).toBe('no-presence')
  })

  test('session tree unreadable → undetermined, never an accusation', () => {
    expect(classifyOwnership({ ...facts, sessionKnown: false, ownedBySession: false }).verdict).toBe('undetermined')
  })

  test('owned but stale heartbeat → undetermined (possibly wedged)', () => {
    expect(classifyOwnership({ ...facts, ageMs: 500_000 }).verdict).toBe('undetermined')
  })
})

describe('classifyProbe with the ownership signal', () => {
  // Drained, idle, channel loaded, nothing seen in the transcript. Before the
  // ownership signal this was the soft `unconfirmed` — which is exactly how a
  // hijacked mailbox could hide, because a hijack DOES drain.
  const base = { running: true, channel: true, presenceFresh: true, drained: true, injected: false, busy: false }

  test('a foreign reader turns the soft verdict into a definite failure', () => {
    expect(classifyProbe({ ...base, foreignReader: true }).verdict).toBe('foreign-reader')
  })

  test('identical facts without a foreign reader stay unconfirmed', () => {
    expect(classifyProbe({ ...base, foreignReader: false }).verdict).toBe('unconfirmed')
  })

  test('undetermined ownership does not change existing behaviour', () => {
    expect(classifyProbe({ ...base, foreignReader: undefined }).verdict).toBe('unconfirmed')
  })

  test('proven injection outranks a foreign reader — delivery is delivery', () => {
    expect(classifyProbe({ ...base, injected: true, foreignReader: true }).verdict).toBe('ok')
  })

  test('a missing channel flag still outranks it (config-certain swallow)', () => {
    expect(classifyProbe({ ...base, channel: false, foreignReader: true }).verdict).toBe('swallowed')
  })

  test('a busy bot with a hijacked mailbox is NOT excused as ok-queued', () => {
    expect(classifyProbe({ ...base, busy: true, foreignReader: true }).verdict).toBe('foreign-reader')
  })
})

describe('shouldAlert', () => {
  const T = 1_000_000_000

  test('alerts on a hijack never seen before', () => {
    expect(shouldAlert('foreign', 0, T)).toBe(true)
  })

  test('suppresses inside the cooldown so a per-minute tick cannot spam', () => {
    expect(shouldAlert('foreign', T - 10 * 60_000, T)).toBe(false)
  })

  test('re-alerts after the cooldown — a hijack is not self-correcting', () => {
    expect(shouldAlert('foreign', T - 61 * 60_000, T)).toBe(true)
  })

  test.each(['owned', 'dead-reader', 'no-presence', 'undetermined'])('never pages for %s', v => {
    expect(shouldAlert(v, 0, T)).toBe(false)
  })
})

describe('the tick log line', () => {
  const T = 1_000_000_000

  test('names its bot: the tick log is shared by every bot', () => {
    expect(logLine({ bot: 'helperbot', verdict: 'no-presence', detail: 'no presence.json' })).toBe('mail ownership: helperbot: no-presence — no presence.json')
  })

  test('a verdict that does not change is logged once an hour, not every minute', () => {
    const key = logKey({ verdict: 'dead-reader', pid: 42 })
    expect(shouldLog(key, null, T)).toBe(true)
    expect(shouldLog(key, { key, at: T - 59 * 60_000 }, T)).toBe(false)
    expect(shouldLog(key, { key, at: T - 60 * 60_000 }, T)).toBe(true)
  })

  test('a new verdict or a new reader is logged at once', () => {
    const last = { key: logKey({ verdict: 'dead-reader', pid: 42 }), at: T - 60_000 }
    expect(shouldLog(logKey({ verdict: 'foreign', pid: 42 }), last, T)).toBe(true)
    expect(shouldLog(logKey({ verdict: 'dead-reader', pid: 43 }), last, T)).toBe(true)
  })

  test('a bot with no mail channel is not checked, and logs nothing', async () => {
    const logged: string[] = []
    const ctx = { botName: 'helperbot', botCmd: 'claude --channels server:web', botDir: '/nonexistent/helperbot' } as BotContext
    expect(await mailOwnershipCheck(ctx, async m => void logged.push(m), T)).toBe('no-mail')
    expect(logged).toEqual([])
  })
})
