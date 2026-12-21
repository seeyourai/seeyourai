// The clock (src/clock/index.ts): once a minute, for every agent, whatever it is given to do. It knows nothing of agents, so the
// tests give it two names and a list.

import { describe, expect, test } from 'bun:test'
import { type Chore, clockAt, runChores, type Turn } from '../src/clock/index.ts'
import { mkdtempSync } from './tmp'

const MIN = 60_000
const at = (minute: number) => new Date(new Date(2026, 0, 7, 9, 0, 5).getTime() + minute * MIN)

function setup(names = ['helperbot', 'notesbot']) {
  const home = mkdtempSync('clock-door-')
  const lines: string[] = []
  const did: string[] = []
  const turns: Turn[] = []
  const agents = names.map(botName => ({ botName }))
  const clock = clockAt(home, { log: async l => { lines.push(l) }, now: () => at(0).getTime() })
  const tick = (minute: number, each?: (a: { botName: string }, t: Turn) => Promise<void>) => clock.tick({
    now: at(minute),
    agents,
    each: each ?? (async (a, t) => { did.push(`fire ${a.botName} x${t.minutes.length}`); turns.push(t) }),
    save: async a => { did.push(`save ${a.botName}`) },
    repoOf: async () => 'one-repo',
    bootTime: () => null,
  })
  return { tick, lines, did, turns }
}

describe('the clock', () => {
  test('every agent is fired, and the saves come after all of them', async () => {
    const c = setup()
    expect(await c.tick(0)).toEqual({ fired: true, failed: [] })
    expect(c.did.slice(0, 2)).toEqual(['fire helperbot x1', 'fire notesbot x1'])
    expect(c.did.slice(2).sort()).toEqual(['save helperbot', 'save notesbot'])
  })

  test('the same minute is fired once; minutes nobody reached are fired by the next tick', async () => {
    const c = setup(['helperbot'])
    await c.tick(0)
    await c.tick(0)
    await c.tick(3)
    expect(c.turns.map(t => t.minutes.length)).toEqual([1, 0, 3])
    expect(c.turns[2]!.gapFrom).toBeNull()
  })

  test('a gap too long to replay is handed over, with one place to collect what was skipped', async () => {
    const c = setup()
    await c.tick(0)
    await c.tick(120)
    const [a, b] = c.turns.slice(2)
    expect(a!.gapFrom).toBe(Math.floor(at(0).getTime() / MIN) * MIN)
    expect(a!.gap).toBeDefined()
    expect(b!.gap).toBe(a!.gap)
  })

  test('an agent that fails is named, and stops neither the others nor the saves', async () => {
    const c = setup()
    const r = await c.tick(0, async a => {
      if (a.botName === 'helperbot') throw new Error('no folder')
      c.did.push(`fire ${a.botName}`)
    })
    expect(r).toEqual({ fired: true, failed: ['helperbot: no folder'] })
    expect(c.lines).toContain('tick failed for helperbot: no folder')
    expect([...c.did].sort()).toEqual(['fire notesbot', 'save helperbot', 'save notesbot'])
  })

  test('a tick that starts while another still fires leaves the minute to it', async () => {
    const c = setup(['helperbot'])
    let inner: { fired: boolean; failed: string[] } | undefined
    await c.tick(0, async () => { inner = await c.tick(0, async () => { c.did.push('fired twice') }) })
    expect(inner).toEqual({ fired: false, failed: [] })
    expect(c.did).not.toContain('fired twice')
  })
})

test('chores run in order; one that fails is said its own way and stops no other', async () => {
  const lines: string[] = []
  const did: string[] = []
  const chore = (name: string, onError?: 'why' | 'quiet', bad = true): Chore<string, number> => ({ name, onError, run: async (agent, turn) => { did.push(`${name} ${agent} ${turn}`); if (bad) throw new Error('boom') } })
  await runChores([chore('sleep check'), chore('mail notice', 'why'), chore('own edits', 'quiet'), chore('last', undefined, false)], 'helperbot', 7, async l => { lines.push(l) })
  expect(did).toEqual(['sleep check helperbot 7', 'mail notice helperbot 7', 'own edits helperbot 7', 'last helperbot 7'])
  expect(lines).toEqual(['sleep check failed', 'mail notice failed: boom'])
})
