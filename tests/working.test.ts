// "Working right now" on Home: the cached busy look (lib/bot/working-cache.ts), the field it adds to
// a bot's brief, how a peer's answer passes through, and what a row and a computer's header say.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createWorkingCache, screenWorking } from '../src/lib/bot/working-cache.ts'
import { createRemoteFleet } from '../src/lib/channels/remote-fleet.ts'
import { gatherBriefs } from '../src/commands/fleet.ts'
import { isWorking, workingText } from '../src/ui/home-list.ts'
import { mkdtemp } from './tmp'

// Imported by a computed name: a browser file, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { BotRow } = (await ui('views/HomeView.tsx')) as { BotRow: (p: { b: Record<string, unknown>; now: Date }) => ReactElement }

const BUSY = ['> hi', '✻ Reading… (3s)', '────', '❯ ', '────', '  esc to interrupt'].join('\n')
const IDLE = ['> hi', '⏺ Hello.', '────', '❯ ', '────'].join('\n')

describe('screenWorking', () => {
  test('the screen of a turn under way is working; an idle one is not; an unreadable one is unknown', () => {
    expect(screenWorking(BUSY)).toBe(true)
    expect(screenWorking(IDLE)).toBe(false)
    expect(screenWorking(null)).toBeUndefined()
  })
})

describe('the working cache', () => {
  const flush = () => new Promise(r => setTimeout(r, 0))
  function make(screens: Record<string, string | null>) {
    let t = 1_000_000
    const looks: string[] = []
    const cache = createWorkingCache({ now: () => t, capture: async s => { looks.push(s); return screens[s] ?? null } })
    return { cache, looks, tick: (ms: number) => { t += ms } }
  }

  test('reads nothing itself: unknown until a background look has finished', async () => {
    const { cache, looks } = make({ a: BUSY })
    expect(cache.peek('a')).toBeUndefined()
    cache.touch('a', 'a')
    expect(cache.peek('a')).toBeUndefined()
    await flush()
    expect(looks).toEqual(['a'])
    expect(cache.peek('a')).toBe(true)
  })

  test('one look per bot per ttl, however often it is touched', async () => {
    const { cache, looks, tick } = make({ a: IDLE })
    for (let i = 0; i < 20; i++) cache.touch('a', 'a')
    await flush()
    tick(5_000); cache.touch('a', 'a'); await flush()
    expect(looks.length).toBe(1)
    tick(6_000); cache.touch('a', 'a'); await flush()
    expect(looks.length).toBe(2)
  })

  test('a look that is too old is unknown again, never served as true; an unreadable screen blanks it', async () => {
    const screens: Record<string, string | null> = { a: BUSY }
    const { cache, tick } = make(screens)
    cache.touch('a', 'a'); await flush()
    expect(cache.peek('a')).toBe(true)
    tick(46_000)
    expect(cache.peek('a')).toBeUndefined()
    screens.a = null
    cache.touch('a', 'a'); await flush()
    expect(cache.peek('a')).toBeUndefined()
  })

  test('a failing capture is unknown, and a dropped bot is forgotten', async () => {
    const cache = createWorkingCache({ now: () => 5, capture: async () => { throw new Error('no tmux') } })
    cache.touch('a', 'a'); await flush()
    expect(cache.peek('a')).toBeUndefined()
    const ok = createWorkingCache({ now: () => 5, capture: async () => BUSY })
    ok.touch('a', 'a'); await flush(); ok.drop('a')
    expect(ok.peek('a')).toBeUndefined()
  })
})

describe('the field on a bot', () => {
  test('a bot with no readable screen carries no `working` key at all (idle, unknown and an older host look alike)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-working-'))
    try {
      const dir = join(home, 'brains', 'quiet')
      await mkdir(join(home, 'bots'), { recursive: true }); await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'CLAUDE.md'), '# quiet\n')
      await writeFile(join(home, 'bots', 'quiet.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
      const briefs = await gatherBriefs({ seeyouraiHome: home, hasSession: async () => false })
      expect(briefs.bots.map(b => b.bot)).toEqual(['quiet'])
      expect('working' in briefs.bots[0]!).toBe(false)
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})

describe('a peer\'s answer', () => {
  const peer = { name: 'otherhost', ip: '127.0.0.1', port: 1, reachable: true, self: false, version: '1', bots: [{ name: 'a', status: 'RUNNING' }] }
  test('`working: true` passes through; false, junk and an older host that sends nothing show nothing', async () => {
    const body = { bots: [
      { bot: 'a', running: true, working: true },
      { bot: 'b', running: true, working: false },
      { bot: 'c', running: true, working: 'yes' },
      { bot: 'd', running: true },
    ] }
    const rf = createRemoteFleet({ peers: async () => [peer], fetch: async () => Response.json(body), log: () => {} })
    const r = await rf.get()
    expect(r.bots.map(b => b.working)).toEqual([true, undefined, undefined, undefined])
  })
})

describe('what Home says', () => {
  const up = { running: true } as const
  test('isWorking needs the host to say so, the bot to be running, and its computer to be answering', () => {
    expect(isWorking({ ...up, working: true })).toBe(true)
    expect(isWorking({ ...up })).toBe(false)
    expect(isWorking({ running: false, working: true })).toBe(false)
    expect(isWorking({ ...up, working: true, remote: { host: 'h', bot: 'b', reachable: false, seenAt: '' } })).toBe(false)
    expect(isWorking({ ...up, working: true, remote: { host: 'h', bot: 'b', reachable: true, seenAt: '' } })).toBe(true)
  })
  test('the computer header counts them, and says nothing when none is', () => {
    expect(workingText([{ ...up, working: true }, { ...up }, { ...up, working: true }])).toBe('2 working')
    expect(workingText([{ ...up, working: true }])).toBe('1 working')
    expect(workingText([{ ...up }])).toBe('')
    expect(workingText([])).toBe('')
  })

  const row = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(BotRow, { b: { bot: 'helper', running: true, channels: [], ...extra }, now: new Date() }))
  test('a working row has the word and the working mark on its picture; an idle one has neither', () => {
    const w = row({ working: true })
    expect(w).toContain('data-testid="working">Working<')
    expect(w).toContain('data-status="working"')
    const i = row({})
    expect(i).not.toContain('Working')
    expect(i).not.toContain('working')
  })
})
