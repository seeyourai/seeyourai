import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { watchForLateChannels, POST_GIVEUP_WATCH_MS, POST_GIVEUP_POLL_MS, type PluginChannel } from '../src/lib/channels/channel-health.ts'

// Giving up must not end OBSERVATION as well as remediation: the channel check
// only runs at launch, so a bot whose channel arrives late would never be seen
// healthy — its give-up alert never corrected and its durable latch left
// set, silently disarming the next outage's alarm. These tests pin the three
// outcomes that has to get right.

const CH: PluginChannel[] = [
  { name: 'telegram', marketplace: 'claude-plugins-official', marker: '/plugins/cache/claude-plugins-official/telegram/' },
]

const AGENT = 4242

describe('watchForLateChannels', () => {
  test('no declared channels is trivially recovered', async () => {
    expect(await watchForLateChannels(AGENT, [], 50, 5, () => true)).toBe('recovered')
  })

  test('a dead agent stops the watch immediately — it must not touch the latch', async () => {
    // The critical case: if the agent was relaunched, the NEW launch owns this
    // bot's channel state and may have latched a fresh failure. A stale watch
    // clearing that would re-open the very hole this closes.
    const out = await watchForLateChannels(AGENT, CH, 10_000, 5, () => false)
    expect(out).toBe('agent-gone')
  })

  needs('ps').test('gives up watching when the window closes with the channel still missing', async () => {
    // This machine's real process table: no telegram child of pid 4242 (a pid the test made up), so it stays missing.
    const started = Date.now()
    const out = await watchForLateChannels(AGENT, CH, 60, 10, () => true)
    expect(out).toBe('absent')
    // bounded — it must not poll forever
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  test('the watch window comfortably covers late spawns', () => {
    expect(POST_GIVEUP_WATCH_MS).toBeGreaterThan(17 * 60_000)
  })

  test('polls slowly — this runs for tens of minutes', () => {
    // ~50 process-table reads for a full watch, not thousands.
    expect(POST_GIVEUP_WATCH_MS / POST_GIVEUP_POLL_MS).toBeLessThan(100)
  })

  needs('ps').test('an agent that dies partway through is caught at the next poll', async () => {
    let polls = 0
    const out = await watchForLateChannels(AGENT, CH, 10_000, 5, () => ++polls < 3)
    expect(out).toBe('agent-gone')
    expect(polls).toBe(3)
  })
})
