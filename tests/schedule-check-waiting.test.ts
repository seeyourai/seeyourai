// A schedule whose `when:` check waits for the owner's OK does not run at all, and must say so: the agent is told at
// once (once per version of the check), brain-check warns after a few hours, and Home lists it with the command in
// full. Agents and commands here are invented examples in a temp dir.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { tickOne } from '../src/commands/tick.ts'
import { checkCommandHash, recordCheckDecision } from '../src/lib/bot/schedule-check-approval.ts'
import { longWaitingChecks, readWaitingSeen, waitedWords, waitingCheckNotice, waitingChecksOf, WAITED_TOO_LONG_MS } from '../src/lib/bot/schedule-check-waiting.ts'
import { waitingCheckChecks } from '../src/lib/bot/skill-checks.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

const NOW = new Date(2026, 0, 8, 12, 0)
const CMD = `test "$(df -k / | awk 'NR==2 {print $4}')" -lt 10485760`

function agent() {
  const base = mkdtempSync(join(tmpdir(), 'syai-when-wait-'))
  const dir = join(base, 'helperbot')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  const write = (name: string, text: string) => writeFileSync(join(dir, 'schedules', `${name}.md`), text)
  write('low-disk', `---\ncron: "0 * * * *"\nwhen: ${CMD}\n---\nWarn the owner when the disk is low.\n`)
  const ctx = makeTestCtx('syai-when-wait-not-a-session', {
    seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'helperbot',
    stateDir: join(dir, '.watchdog'), logFile: join(dir, '.watchdog', 'h.log'), harnessDir: base,
  })
  const told: string[] = []
  const logs: string[] = []
  let failTell = false
  const deps = {
    autosync: async () => {},
    log: async (m: string) => void logs.push(m),
    run: async () => true,
    tellWaiting: async (to: string, text: string) => {
      if (failTell) throw new Error('mailbox full')
      told.push(`${to}: ${text}`)
    },
  }
  // No check is ever started here: a started one would be a bug.
  const hooks = { now: () => NOW.getTime(), startCheck: () => { throw new Error('a check that waits must not start') } }
  return { base, dir, ctx, told, logs, deps, hooks, write, failTell: (v: boolean) => { failTell = v }, done: () => rmSync(base, { recursive: true, force: true }) }
}

const at = (min: number) => new Date(NOW.getTime() + min * 60_000)

describe('the agent is told at once, once per version of the check', () => {
  test('told on the first tick that sees it, not on the next ones, and again when the command changes', async () => {
    const a = agent()
    try {
      await tickOne(a.ctx, a.deps, at(1), a.hooks)
      expect(a.told).toHaveLength(1)
      expect(a.told[0]).toContain('helperbot: Your schedule "low-disk" is saved, but it is NOT running')
      expect(a.told[0]).toContain('seeyourai schedule approve helperbot low-disk')
      expect(a.told[0]).toContain('You cannot approve it yourself')
      for (let m = 2; m < 6; m++) await tickOne(a.ctx, a.deps, at(m), a.hooks)
      expect(a.told).toHaveLength(1)

      a.write('low-disk', `---\ncron: "0 * * * *"\nwhen: ${CMD} || true\n---\nWarn the owner when the disk is low.\n`)
      await tickOne(a.ctx, a.deps, at(7), a.hooks)
      expect(a.told).toHaveLength(2)
      expect(readWaitingSeen(a.base, 'helperbot')['low-disk']).toMatchObject({ hash: checkCommandHash(`${CMD} || true`, 60), since: at(7).getTime(), told: at(7).getTime() })
    } finally { a.done() }
  })

  test('the time limit alone is a new version too', async () => {
    const a = agent()
    try {
      await tickOne(a.ctx, a.deps, at(1), a.hooks)
      a.write('low-disk', `---\ncron: "0 * * * *"\nwhen: ${CMD}\nwhen_timeout: 300\n---\nWarn.\n`)
      await tickOne(a.ctx, a.deps, at(2), a.hooks)
      expect(a.told).toHaveLength(2)
    } finally { a.done() }
  })

  test('a failed tell is tried again at the next tick, and the time it began waiting is kept', async () => {
    const a = agent()
    try {
      a.failTell(true)
      await tickOne(a.ctx, a.deps, at(1), a.hooks)
      expect(a.told).toHaveLength(0)
      expect(a.logs.some(l => l.includes('could not tell the agent'))).toBe(true)
      a.failTell(false)
      await tickOne(a.ctx, a.deps, at(2), a.hooks)
      expect(a.told).toHaveLength(1)
      expect(readWaitingSeen(a.base, 'helperbot')['low-disk']?.since).toBe(at(1).getTime())
    } finally { a.done() }
  })

  test('not told for an approved or declined check, a paused schedule, or one with no check; forgotten once approved or removed', async () => {
    const a = agent()
    try {
      a.write('plain', '---\ncron: "0 9 * * *"\n---\nGo.\n')
      a.write('paused', '---\ncron: "0 9 * * *"\nenabled: false\nwhen: true\n---\nPaused.\n')
      a.write('ok', '---\ncron: "0 9 * * *"\nwhen: true\n---\nApproved.\n')
      a.write('no', '---\ncron: "0 9 * * *"\nwhen: false\n---\nDeclined.\n')
      recordCheckDecision(a.base, { agent: 'helperbot', schedule: 'ok', command: 'true', timeoutSec: 60, decision: 'approved' })
      recordCheckDecision(a.base, { agent: 'helperbot', schedule: 'no', command: 'false', timeoutSec: 60, decision: 'declined' })
      await tickOne(a.ctx, a.deps, at(1), a.hooks)
      expect(a.told.map(t => t.match(/"([^"]+)"/)![1])).toEqual(['low-disk'])
      expect(Object.keys(readWaitingSeen(a.base, 'helperbot'))).toEqual(['low-disk'])

      recordCheckDecision(a.base, { agent: 'helperbot', schedule: 'low-disk', command: CMD, timeoutSec: 60, decision: 'approved' })
      await tickOne(a.ctx, { ...a.deps, run: async () => true }, at(2), { now: () => NOW.getTime(), startCheck: () => {} })
      expect(readWaitingSeen(a.base, 'helperbot')).toEqual({})
      expect(a.told).toHaveLength(1)
    } finally { a.done() }
  })

  test('the tick never approves and never runs a waiting check', async () => {
    const a = agent()
    try {
      // `at(0)` is the top of the hour: the schedule is due, and its check is held for the owner.
      await tickOne(a.ctx, a.deps, NOW, a.hooks)
      expect(a.logs.some(l => l.includes('check waiting for your OK'))).toBe(true)
      expect(waitingChecksOf(a.base, 'helperbot', a.dir).map(w => w.schedule)).toEqual(['low-disk'])
    } finally { a.done() }
  })
})

describe('brain-check', () => {
  const opts = (base: string, dir: string, now: number) => ({ home: base, botDir: dir, agent: 'helperbot', builtIn: [], knows: () => true, now })

  test('warns when an enabled schedule has waited more than a few hours, with its name and since when', async () => {
    const a = agent()
    try {
      await tickOne(a.ctx, a.deps, at(1), a.hooks)
      expect(waitingCheckChecks(opts(a.base, a.dir, at(1).getTime() + WAITED_TOO_LONG_MS - 60_000))).toEqual([])
      const later = at(1).getTime() + 5 * 3_600_000
      const found = waitingCheckChecks(opts(a.base, a.dir, later))
      expect(found).toHaveLength(1)
      expect(found[0]!.where).toBe('schedules/low-disk.md')
      expect(found[0]!.text).toContain('is NOT running')
      expect(found[0]!.text).toContain('for 5 hours')
      expect(found[0]!.text).toContain(`since ${at(1).toISOString().slice(0, 16).replace('T', ' ')} UTC`)
      expect(found[0]!.fix).toContain('seeyourai schedule approve helperbot low-disk')

      // Paused: not warned. Approved: not warned.
      a.write('low-disk', `---\ncron: "0 * * * *"\nenabled: false\nwhen: ${CMD}\n---\nWarn.\n`)
      expect(waitingCheckChecks(opts(a.base, a.dir, later))).toEqual([])
      a.write('low-disk', `---\ncron: "0 * * * *"\nwhen: ${CMD}\n---\nWarn.\n`)
      recordCheckDecision(a.base, { agent: 'helperbot', schedule: 'low-disk', command: CMD, timeoutSec: 60, decision: 'approved' })
      expect(longWaitingChecks(a.base, 'helperbot', a.dir, later)).toEqual([])
    } finally { a.done() }
  })

  test('a check the tick has not seen yet is dated by its file', () => {
    const a = agent()
    try {
      const w = waitingChecksOf(a.base, 'helperbot', a.dir)
      expect(w).toHaveLength(1)
      expect(Math.abs(w[0]!.since - Date.now())).toBeLessThan(60_000)
    } finally { a.done() }
  })

  test('waited, in words', () => {
    expect(waitedWords(10 * 60_000)).toBe('1 hour')
    expect(waitedWords(3.5 * 3_600_000)).toBe('3 hours')
    expect(waitedWords(72 * 3_600_000)).toBe('3 days')
  })
})

test('the notice says what to tell the owner and that the agent cannot approve it', () => {
  const t = waitingCheckNotice('helperbot', 'low-disk')
  expect(t).toContain('NOT running')
  expect(t).toContain('Do not tell the owner it is set')
  expect(t).toContain('Waiting on you')
})

// --- Home ---

const ui = (f: string) => import(`../src/ui/${f}`)
const { visibleCommand, hasHiddenChars } = (await ui('check-command.ts')) as { visibleCommand(c: string): string; hasHiddenChars(c: string): boolean }
type Check = { bot: string; name: string; purpose: string; command: string; timeoutSec: number; hash: string; since: number }
type Item = { bot: string; host?: string; id: string; title: string; status: string; priority: string; blocks: number; updated: string }
const { WaitingList, waitingBlocks } = (await ui('views/HomeView.tsx')) as {
  WaitingList: (p: { items: Item[]; checks?: Check[]; refusal?: string | null; open?: boolean; now?: number }) => ReactElement
  waitingBlocks: (items: Item[], checks: Check[]) => { bot: string; host?: string; items: Item[]; checks: Check[] }[]
}

describe('Home: Waiting on you', () => {
  const check = (o: Partial<Check> = {}): Check => ({ bot: 'helperbot', name: 'low-disk', purpose: 'Warn the owner when the disk is low.', command: CMD, timeoutSec: 60, hash: 'h1', since: NOW.getTime() - 5 * 3_600_000, ...o })
  const card = (bot: string, id: string, host?: string): Item => ({ bot, ...(host ? { host } : {}), id, title: `Card ${id}`, status: 'To Do', priority: 'none', blocks: 0, updated: '2026-01-08 10:00' })
  const unescape = (h: string) => h.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

  test('a waiting check: which agent, what it is for, the command in full, one Approve button, counted with the cards', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { items: [card('helperbot', 'c1')], checks: [check()], refusal: null, now: NOW.getTime() }))
    expect(html.match(/data-testid="waiting-bot"/g)).toHaveLength(1)
    expect(html).toContain('Schedule “low-disk” is not running')
    expect(html).toContain('Warn the owner when the disk is low.')
    expect(unescape(html)).toContain(CMD)
    expect(html.match(/data-testid="check-waiting-approve"/g)).toHaveLength(1)
    expect(html).not.toContain('Decline')
    expect(html).toContain('href="/schedules/helperbot/low-disk"')
    expect(html).toContain('>2<')
    expect(html).toContain('Waiting 5h 0m')
  })

  test('a very long or multi-line command is shown whole', () => {
    const long = 'echo ' + 'abc '.repeat(3000) + '\nexit 0'
    const html = renderToStaticMarkup(createElement(WaitingList, { items: [], checks: [check({ command: long })], now: NOW.getTime() }))
    expect(unescape(html)).toContain(long)
    expect(html).not.toContain('…')
  })

  test('characters that draw nothing or turn the text around are shown as their codes, and said so', () => {
    const odd = 'test -f ok\u202E && rm -rf x\u200B\u0007'
    expect(visibleCommand(odd)).toBe('test -f ok⟨U+202E⟩ && rm -rf x⟨U+200B⟩⟨U+0007⟩')
    expect(visibleCommand('a\tb\nc')).toBe('a\tb\nc')
    expect(hasHiddenChars('plain one')).toBe(false)
    expect(hasHiddenChars(odd)).toBe(true)
    expect(hasHiddenChars(odd)).toBe(true) // the same answer twice: no regex state left over
    const html = renderToStaticMarkup(createElement(WaitingList, { items: [], checks: [check({ command: odd })], now: NOW.getTime() }))
    expect(html).toContain('⟨U+202E⟩')
    expect(html).not.toContain('\u202E')
    expect(html).toContain('data-testid="check-waiting-hidden"')
  })

  test('a device that may not approve gets the terminal command instead of the button', () => {
    for (const refusal of ['no-session', 'needs-owner', 'sign-in-off']) {
      const html = renderToStaticMarkup(createElement(WaitingList, { items: [], checks: [check()], refusal, now: NOW.getTime() }))
      expect(html).not.toContain('check-waiting-approve')
      expect(html).toContain('seeyourai schedule approve helperbot low-disk')
    }
  })

  test("blocks: a bot's checks join its own block on this computer, never a same-named bot elsewhere, and come first", () => {
    const blocks = waitingBlocks([card('otherbot', 'o1'), card('helperbot', 'r1', 'demo-host'), card('helperbot', 'h1')], [check()])
    expect(blocks.map(b => `${b.bot}${b.host ? '@' + b.host : ''}:${b.checks.length}/${b.items.length}`)).toEqual(['helperbot:1/1', 'otherbot:0/1', 'helperbot@demo-host:0/1'])
    expect(waitingBlocks([], [check({ bot: 'newbot' })]).map(b => b.bot)).toEqual(['newbot'])
  })

  test('nothing waiting: nothing drawn', () => {
    expect(renderToStaticMarkup(createElement(WaitingList, { items: [], checks: [] }))).toBe('')
  })
})
