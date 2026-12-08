// attach must fail with a CLEAR message when a bot isn't running, never a raw tmux
// error: this is the recovery path and the error is read under pressure. (The
// interactive attach itself isn't unit-tested; the not-running gate is.)
import { test, expect, describe } from 'bun:test'
import { attachBot, NotRunningError } from '../src/commands/attach.ts'
import type { BotContext } from '../src/lib/bot/config.ts'

// A ctx whose tmux session is guaranteed not to exist.
const deadCtx = () =>
  ({ botName: 'ghostbot', tmuxSession: `syai-nope-${process.pid}-${Math.floor(performance.now())}` }) as BotContext

describe('attach: not-running gate', () => {
  test('attachBot throws NotRunningError with a start hint when the session is absent', async () => {
    const ctx = deadCtx()
    let err: unknown
    try {
      await attachBot(ctx)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(NotRunningError)
    expect((err as Error).message).toContain("isn't running")
    expect((err as Error).message).toContain('seeyourai agent run ghostbot') // the safe next step
  })
})
