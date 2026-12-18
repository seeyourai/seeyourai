// Commitments, part 2: the points an independent review found in the due check (docs/design/commitments-and-goals.md),
// each pinned here with a test that failed before its fix. The planner is pure; the tick step runs on real files with a
// fake readiness and a fake delivery: no agent is started or messaged. Every name is invented.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp'
import { cardNeed, lateWords, nudgePrompt, quoteAround, withLedger, type DueSend } from '../src/lib/bot/commitment-due.ts'
import { dayKey, dueIsPast, dueWords, ownerCommitments, parseDue, startOfDay } from '../src/lib/bot/commitment-model.ts'
import { checkOwnerMessage, peopleAt, type PeopleHere } from '../src/lib/bot/commitment-owner.ts'
import type { AlertClock } from '../src/lib/claude/auth-health.ts'
import { ledgerPath, onATurn, readLedger } from '../src/commands/commitment-tick.ts'
import { providerStateDir } from '../src/lib/bot/provider.ts'
import { ONE_AT_A_TIME, openTurn } from '../src/lib/claude/turn.ts'
import { peopleOf } from '../src/commands/board-commit-cli.ts'
import { changeBoard, loadBoard, waitingOnHuman } from '../src/lib/bot/board.ts'
import { isWaitingOnYou } from '../src/lib/bot/board-model.ts'
import { parsePeerWork, workOf } from '../src/lib/bot/board-work.ts'
import { setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import type { BotContext } from '../src/lib/bot/config.ts'
import { authDir, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { memberAllows } from '../src/lib/access/member-policy.ts'
import { boardRoutes } from '../src/commands/board-routes.ts'
import { chipLabel, whoTone } from '../src/ui/board-view.ts'
import { waitingOnYou } from '../src/ui/task-page.ts'
import { MEMBER, OWNER, PEOPLE, agent, asked, at, card, plan, rig, soloLine } from './helpers/commitment-rig.ts'

/** Runs `fn` with the process in time zone `tz`, and puts it back. */
function inZone(tz: string, fn: () => void) {
  const was = process.env.TZ
  process.env.TZ = tz
  try { fn() } finally { process.env.TZ = was ?? 'Etc/UTC' }
}

// ---------------------------------------------------------------- 1. the day, on the alert clock

describe('1. one zone: the alert clock', () => {
  const LA: AlertClock = { timeZone: 'America/Los_Angeles', quietStartMin: 0, quietEndMin: 0 }
  const TOKYO: AlertClock = { timeZone: 'Asia/Tokyo', quietStartMin: 0, quietEndMin: 0 }
  for (const proc of ['Etc/UTC', 'America/New_York']) {
    test(`a date alone is the start of that day in ALERT_TIMEZONE, with the process in ${proc}`, () => {
      inZone(proc, () => {
        const c = card({ due: '2026-12-11' })
        // Los Angeles: the 11th starts at 08:00 UTC. Never asked on the 10th there.
        expect(plan({ now: at('2026-12-11T07:59:00Z'), cards: [c], clock: LA }).sends).toEqual([])
        expect(plan({ now: at('2026-12-11T00:00:00Z'), cards: [c], clock: LA }).sends).toEqual([])
        expect(plan({ now: at('2026-12-11T08:00:00Z'), cards: [c], clock: LA }).sends.length).toBe(1)
        // Tokyo: the 11th starts at 15:00 UTC on the 10th.
        expect(plan({ now: at('2026-12-10T14:59:00Z'), cards: [c], clock: TOKYO }).sends).toEqual([])
        expect(plan({ now: at('2026-12-10T15:00:00Z'), cards: [c], clock: TOKYO }).sends.length).toBe(1)
        // A time without a zone is that wall time there.
        const timed = card({ due: '2026-12-11 09:00' })
        expect(cardNeed(timed, at('2026-12-11T16:59:00Z'), LA.timeZone).ask).toBe(false)
        expect(cardNeed(timed, at('2026-12-11T17:00:00Z'), LA.timeZone).ask).toBe(true)
        expect(parseDue('2026-12-11', TOKYO.timeZone)).toMatchObject({ text: '2026-12-11', dateOnly: true, at: at('2026-12-10T15:00:00Z') })
      })
    })

    test(`the prompt's times and words are on the alert clock, with the process in ${proc}`, () => {
      inZone(proc, () => {
        const now = at('2026-12-10T15:30:00Z') // 00:30 on the 11th in Tokyo, 07:30 on the 10th in Los Angeles
        const p = plan({ now, cards: [card({ due: '2026-12-11' })], clock: TOKYO })
        const text = nudgePrompt(p.sends[0]!, now, TOKYO.timeZone)
        expect(text.split('\n')[0]).toStartWith('[commitments-due 2026-12-11 00:30]')
        expect(text).toContain('said 2026-12-05 19:00') // 10:00 UTC in Tokyo
        expect(text).toContain('due today (2026-12-11)')
        expect(lateWords('2026-12-11', now, LA.timeZone)).toBe('due today') // not yet due there; never "overdue"
      })
    })
  }
})

describe('1b. a due time with an offset, and a date alone on a clock-change day', () => {
  test('a time with an offset is written and read on the alert clock: the date, the words and the sort agree', async () => {
    inZone('Asia/Tokyo', () => {
      // 14:00 UTC on the 11th is 09:00 on the 11th in New York (and 23:00 in Tokyo, where the process is).
      const d = parseDue('2026-12-11T14:00:00Z', 'America/New_York')
      expect(d).toMatchObject({ text: '2026-12-11 09:00', at: at('2026-12-11T14:00:00Z'), dateOnly: false })
      // Read back in the same zone: the same instant.
      expect(parseDue('2026-12-11 09:00', 'America/New_York')).toMatchObject({ at: at('2026-12-11T14:00:00Z') })
      // 03:00 UTC on the 12th is still the 11th in New York.
      const late = parseDue('2026-12-12T03:00:00Z', 'America/New_York')
      expect(late).toMatchObject({ text: '2026-12-11 22:00' })
      expect(dueWords('2026-12-11 22:00', at('2026-12-11T15:00:00Z'), 'America/New_York')!.text).toBe('due today at 22:00')
      expect(lateWords('2026-12-11 22:00', at('2026-12-12T04:00:00Z'), 'America/New_York')).toBe('due today')
      // A date alone has passed only once its day is over there; a local time once its moment has.
      const day = parseDue('2026-12-11', 'America/New_York') as { text: string; at: Date; dateOnly: boolean }
      expect(dueIsPast(day, at('2026-12-12T04:59:00Z'), 'America/New_York')).toBe(false)
      expect(dueIsPast(day, at('2026-12-12T05:00:00Z'), 'America/New_York')).toBe(true)
      // The sort: by instant on the alert clock, so the 11th 22:00 comes before the 12th.
      const s = ownerCommitments([{ bot: 'helperbot', board: { statuses: ['To Do', 'Done'], tasks: [
        { id: 'HELP-2', title: 'b', status: 'To Do', assignee: ['@human'], labels: ['commitment'], due: '2026-12-12' },
        { id: 'HELP-1', title: 'a', status: 'To Do', assignee: ['@human'], labels: ['commitment'], due: '2026-12-11 22:00' },
      ] } }], 'America/New_York')
      expect(s.map(x => x.id)).toEqual(['HELP-1', 'HELP-2'])
    })
    // board commit and snooze write it in the alert zone, and refuse a date past THERE (the process is in Tokyo).
    const was = process.env.TZ
    process.env.TZ = 'Asia/Tokyo'
    try { await rig(['helperbot'], async r => {
      await writeFile(join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), `${JSON.stringify(soloLine('own1', 'Next I have to call the bank.', '2026-12-11T13:00:00Z'))}\n`)
      const ny = { bot: 'helperbot', by: 'bot' as const, timeZone: 'America/New_York' }
      const msg = { thread: 'main', id: 'own1', ts: '2026-12-11T13:00:00Z', text: 'Next I have to call the bank.' }
      // 02:00 UTC on the 12th: still the 11th in New York, so the 11th is not past.
      const made = await changeBoard(r.dir('helperbot'), { action: 'commit', title: 'Call the bank', who: 'you', agent: 'helperbot', due: '2026-12-11', msg }, at('2026-12-12T02:00:00Z'), '@helperbot', ny)
      await changeBoard(r.dir('helperbot'), { action: 'snooze', id: made.id!, until: '2026-12-12T14:00:00Z' }, at('2026-12-12T02:00:00Z'), '@helperbot', ny)
      expect((await loadBoard(r.dir('helperbot'))).tasks[0]!.due).toBe('2026-12-12 09:00')
      await expect(changeBoard(r.dir('helperbot'), { action: 'snooze', id: made.id!, until: '2026-12-10' }, at('2026-12-12T02:00:00Z'), '@helperbot', ny)).rejects.toThrow('has passed')
    }) } finally { process.env.TZ = was ?? 'Etc/UTC' }
  })

  test('a date alone starts on its own day, also where a clock change skips midnight', () => {
    // Each of these zones has moved its clocks at midnight: the day then begins at 01:00, never at 23:00 the day before.
    const days: [string, string][] = [['America/Havana', '2026-03-08'], ['America/Santiago', '2026-09-06'], ['Atlantic/Azores', '2026-03-29']]
    for (const [tz, day] of days) {
      const [y, m, d] = day.split('-').map(Number) as [number, number, number]
      const start = startOfDay(y, m, d, tz)
      expect(dayKey(start, tz)).toBe(day)
      expect(dayKey(start.getTime() - 1000, tz) < day).toBe(true)
      expect((parseDue(day, tz) as { at: Date }).at).toEqual(start)
    }
    // And every day of a year in each, the same.
    for (const [tz] of days) {
      for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 86_400_000) {
        const key = new Date(t).toISOString().slice(0, 10)
        const start = (parseDue(key, tz) as { at: Date }).at
        expect([dayKey(start, tz), dayKey(start.getTime() - 1000, tz) < key]).toEqual([key, true])
      }
    }
  })
})

// ---------------------------------------------------------------- 2. one stuck agent

describe('2. one agent that cannot be typed to does not block the others', () => {
  test('the planner passes over an agent that is awake but not at its input box', async () => {
    await rig(['helperbot', 'gardenbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-09') // older: would be first
      await r.commit('gardenbot', 'own2', 'Order the seeds', '2026-12-10')
      const notHelper = async (c: BotContext) => c.botName !== 'helperbot'
      for (let day = 11; day <= 13; day++) {
        const sent = await r.tick(at(`2026-12-${day}T09:00:00Z`), { canType: notHelper })
        if (day === 11) expect(sent.map(s => s.split(':')[0])).toEqual(['gardenbot'])
        else expect(sent).toEqual([])
      }
      // Once helperbot is at its box, its card is asked about.
      expect((await r.tick(at('2026-12-14T09:00:00Z'))).map(s => s.split(':')[0])).toEqual(['helperbot'])
    })
  })

  test('the input box is looked at again right before typing: gone, and nothing is recorded or sent', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      let looks = 0
      const sent = await r.tick(at('2026-12-11T09:00:00Z'), { canType: async () => ++looks === 1 })
      expect(looks).toBe(2)
      expect(sent).toEqual([])
      expect(await r.cardText('helperbot', id)).not.toContain('asked ')
      expect(readLedger(ledgerPath(r.home))).toEqual([])
    })
  })

  test('a prompt that could not be typed skips that agent for 10 minutes, and another agent is asked meanwhile', async () => {
    await rig(['helperbot', 'gardenbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-09') // older: would be first
      await r.commit('gardenbot', 'own2', 'Order the seeds', '2026-12-10')
      const helperStuck = async (c: BotContext, p: string) => (c.botName === 'helperbot' ? 'tmux refused the paste' : (sent.push(`${c.botName}: ${p}`), true))
      const sent: string[] = []
      await r.tick(at('2026-12-11T09:00:00Z'), { deliver: helperStuck })
      expect(sent).toEqual([])
      await r.tick(at('2026-12-11T09:01:00Z'), { deliver: helperStuck })
      expect(sent.map(x => x.split(':')[0])).toEqual(['gardenbot'])
    })
  })
})

// ---------------------------------------------------------------- 3. busy is not an attempt; a retry is the same text

describe('3. an agent on a turn', () => {
  test('an agent that takes one message per turn is not at its box while its turn runs', async () => {
    await rig(['helperbot'], async r => {
      const ctx = await r.ctx('helperbot')
      const dir = providerStateDir(r.home, 'helperbot')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'running'), `x ${ONE_AT_A_TIME}\n`)
      expect(onATurn(ctx)).toBe(false)
      openTurn(dir, { key: 'k' })
      expect(onATurn(ctx)).toBe(true)
    })
  })
})

// ---------------------------------------------------------------- 4. people as they were when it was said

describe('4. a message is judged by the people here when it was written', () => {
  const t = (s: string) => at(s).getTime()
  async function threads(lines: Record<string, unknown>[]) {
    const dir = await mkdtemp(join(tmpdir(), 'syai-due-people-'))
    await writeFile(join(dir, 'main.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
    return dir
  }
  test('an owner record or a member made after the message does not silence it; one made before does', async () => {
    const dir = await threads([soloLine('solo1', 'Next I have to book the electrician.', '2026-12-01T10:00:00Z')])
    try {
      const check = (p: PeopleHere) => checkOwnerMessage({ threadsDir: dir, from: 'solo1', now: at('2026-12-11T09:00:00Z'), maxAgeDays: null, ...p })
      expect(check({ soloOwner: true, ownerRecord: false }).ok).toBe(true)
      // The owner made their record today: yesterday's words still count.
      expect(check({ soloOwner: true, ownerRecord: true, ownerSince: t('2026-12-10T09:00:00Z'), membersSince: [] }).ok).toBe(true)
      // A member added since: the same.
      expect(check({ soloOwner: false, ownerRecord: false, membersSince: [t('2026-12-10T09:00:00Z')] }).ok).toBe(true)
      // Made before it: refused, as before.
      expect(check({ soloOwner: true, ownerRecord: true, ownerSince: t('2026-11-30T09:00:00Z'), membersSince: [] }).ok).toBe(false)
      expect(check({ soloOwner: false, ownerRecord: false, membersSince: [t('2026-11-30T09:00:00Z')] }).ok).toBe(false)
      // No readable time: always there.
      expect(check({ soloOwner: true, ownerRecord: true, ownerSince: -Infinity, membersSince: [] }).ok).toBe(false)
      expect(check({ soloOwner: false, ownerRecord: false, membersSince: [-Infinity] }).ok).toBe(false)
      // Without the times (an unreadable sign-in file): as strict as before.
      expect(check({ soloOwner: true, ownerRecord: true }).ok).toBe(false)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('everything else stays as strict: a member, another computer, an app, a program, a lowered session, a bad edit', async () => {
    const later = { soloOwner: true, ownerRecord: true, ownerSince: t('2026-12-10T09:00:00Z'), membersSince: [t('2026-12-10T09:00:00Z')] }
    const ts = '2026-12-01T10:00:00Z'
    const dir = await threads([
      { ...soloLine('mem1', 'x', ts), person_id: MEMBER, role: 'member' },
      { ...soloLine('far1', 'x', ts), via: 'demo-mac' },
      { ...soloLine('app1', 'x', ts), source: { app: 'chatapp' } },
      { ...soloLine('auto1', 'x', ts), auto: 'canvas' },
      { ...soloLine('low1', 'x', ts), level: 'full' },
      soloLine('ed1', 'x', ts),
      { kind: 'edit', target: 'ed1', text: 'y', ts: '2026-12-10T10:00:00Z', via: 'this computer', auth: 'password', level: 'owner' },
    ])
    try {
      for (const id of ['mem1', 'far1', 'app1', 'auto1', 'low1', 'ed1']) expect(checkOwnerMessage({ threadsDir: dir, from: id, now: at('2026-12-11T09:00:00Z'), maxAgeDays: null, ...later }).ok).toBe(false)
      expect(peopleAt(later, t('2026-12-01T10:00:00Z'))).toEqual({ soloOwner: true, ownerRecord: false })
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('`board commit` goes by the members there are NOW: one removed and added again does not let an old line through', async () => {
    await rig(['helperbot'], async r => {
      const { runBoard } = await import('../src/commands/board-cli.ts')
      // Written with a sign-in and no person on it, on the 1st; the member was removed and added again on the 3rd.
      await writeFile(join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), `${JSON.stringify(soloLine('solo1', 'Next I have to book the electrician.', '2026-12-01T10:00:00Z'))}\n`)
      const readded: PeopleHere = { soloOwner: false, ownerRecord: false, membersSince: [at('2026-12-03T10:00:00Z').getTime()] }
      const run = (people: PeopleHere) => runBoard(['commit', 'Book the electrician', '--who', 'you', '--due', '2026-12-11', '--from', 'solo1'], { home: r.home, env: { BOT_NAME: 'helperbot', BOT_DIR: r.dir('helperbot') }, cwd: r.home, now: () => at('2026-12-04T09:00:00Z'), people: async () => people })
      const out = await run(readded).catch((e: Error) => ({ text: e.message, code: 1 }))
      expect(out.text).toContain('not made')
      expect((await loadBoard(r.dir('helperbot'))).tasks).toEqual([])
      // With no member at all, it is the owner's own (the solo owner), as before.
      expect((await run({ soloOwner: true, ownerRecord: false, membersSince: [] })).text).toContain('a commitment')
      // The due check judges the same line by the people as they were on the 1st: no member yet, so it counts.
      const dir = join(r.home, 'channels', 'helperbot', 'web', 'threads')
      expect(checkOwnerMessage({ threadsDir: dir, from: 'solo1', now: at('2026-12-11T09:00:00Z'), maxAgeDays: null, ...readded }).ok).toBe(true)
    })
  })

  test('on real files: the owner makes their record after the card, and it is still asked about; `board commit` takes yesterday\'s words', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'solo1', 'Book the electrician', '2026-12-11', { line: { auth: 'password', person_id: undefined, role: undefined } })
      const dir = authDir(r.home)
      const people = async (records: Record<string, unknown>) => saveAuth(dir, { ...(await loadAuth(dir)), people: records as never })
      await people({ [OWNER]: { id: OWNER, name: 'Casey', role: 'owner', agents: [], createdAt: at('2026-12-10T09:00:00Z').getTime(), updatedAt: 0 } })
      const sent = await r.tick(at('2026-12-11T09:00:00Z'), { people: () => peopleOf(r.home) })
      expect(sent.length).toBe(1)
      expect(await r.cardText('helperbot', id)).not.toContain('Not asked about')
      // Sign-in turned off since: the record and the line are the same, so it still works.
      await saveAuth(dir, { ...(await loadAuth(dir)), enforce: false })
      expect((await peopleOf(r.home)).ownerSince).toBe(at('2026-12-10T09:00:00Z').getTime())
      // A record with no readable time counts as always there (the sign-in file is then unreadable, which is strictest).
      const raw = JSON.parse(await readFile(join(dir, 'auth.json'), 'utf8'))
      raw.people[OWNER].createdAt = 'soon'
      await writeFile(join(dir, 'auth.json'), JSON.stringify(raw))
      const strict = await peopleOf(r.home)
      expect(strict).toEqual({ soloOwner: false, ownerRecord: true })
      expect(peopleAt(strict, at('2026-12-01T10:00:00Z').getTime())).toEqual({ soloOwner: false, ownerRecord: true })
    })
  })

  test('a held card says so on Home ("not being asked about"), and its note says what the owner can do', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      await writeFile(join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), `${JSON.stringify({ kind: 'delete', target: 'own1', ts: '2026-11-21T10:00:00Z', text: '' })}\n`, { flag: 'a' })
      await r.tick(at('2026-12-11T09:00:00Z'))
      const text = await r.cardText('helperbot', id)
      expect(text).toContain('say it again in your dashboard chat')
      const b = await loadBoard(r.dir('helperbot'))
      const said = ownerCommitments([{ bot: 'helperbot', board: b }])
      expect(said[0]).toMatchObject({ id, held: true }) // Home draws it as "not being asked about" (tests/commitments-home.test.tsx)
    })
  })
})


// ---------------------------------------------------------------- 5. a clock that was wrong

describe('5. a future-dated entry holds for a day at most', () => {
  test('the ledger: one far ahead is rewritten to now, once, and logged; other cards are asked the next day', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      await mkdir(join(r.home, '.watchdog'), { recursive: true })
      await writeFile(ledgerPath(r.home), JSON.stringify({ asks: [{ at: '2031-06-01T09:00:00.000Z', agent: 'gardenbot', owner: true, state: 'asked', cards: [] }] }))
      expect(await r.tick(at('2026-12-11T09:00:00Z'))).toEqual([])
      expect(readLedger(ledgerPath(r.home))[0]!.at).toBe('2026-12-11T09:00:00.000Z')
      expect(r.logs.filter(l => l.includes('rewritten to now')).length).toBe(1)
      await r.tick(at('2026-12-11T09:01:00Z'))
      expect(r.logs.filter(l => l.includes('rewritten to now')).length).toBe(1)
      expect((await r.tick(at('2026-12-12T09:00:00Z'))).length).toBe(1)
    })
  })

  test('a card: an ask dated years ahead is rewritten to now; one an hour ahead just waits', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const f = await r.cardFile('helperbot', id)
      await writeFile(f, (await readFile(f, 'utf8')).replace(/^nudges: \[\]$/m, `nudges:\n  - '${asked('2030-01-01T09:00:00Z', '2026-12-11', 'first')}'`))
      expect(await r.tick(at('2026-12-11T09:00:00Z'))).toEqual([])
      expect(await r.cardText('helperbot', id)).toContain("'asked 2026-12-11T09:00:00.000Z for 2026-12-11 first'")
      // A week on, the "still open?" comes: the wrong clock no longer holds it.
      expect((await r.tick(at('2026-12-18T09:00:00Z')))[0]).toContain('still open')
    })
    // The same ask in the ledger too (the clock was wrong when it was typed): both are set to now, and the card gets it once.
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const wrong = asked('2030-01-01T09:00:00Z', '2026-12-11', 'first')
      const f = await r.cardFile('helperbot', id)
      await writeFile(f, (await readFile(f, 'utf8')).replace(/^nudges: \[\]$/m, `nudges:\n  - '${wrong}'`))
      await mkdir(join(r.home, '.watchdog'), { recursive: true })
      await writeFile(ledgerPath(r.home), JSON.stringify({ asks: [{ at: '2030-01-01T09:00:00.000Z', agent: 'helperbot', owner: true, state: 'asked', cards: [{ board: join(r.dir('helperbot'), 'backlog'), id, entry: wrong, written: true }] }] }))
      expect(await r.tick(at('2026-12-11T09:00:00Z'))).toEqual([])
      const text = await r.cardText('helperbot', id)
      expect(text.match(/asked /g)!.length).toBe(1)
      expect(text).toContain("'asked 2026-12-11T09:00:00.000Z for 2026-12-11 first'")
      expect(readLedger(ledgerPath(r.home))[0]!.cards[0]!.entry).toBe('asked 2026-12-11T09:00:00.000Z for 2026-12-11 first')
      expect(await r.tick(at('2026-12-12T09:00:00Z'))).toEqual([])
    })
    const soon = card({ nudges: [asked('2026-12-11T10:00:00Z', '2026-12-11', 'first')] })
    expect(cardNeed(soon, at('2026-12-11T09:00:00Z'), 'Etc/UTC')).toMatchObject({ ask: false })
  })
})

// ---------------------------------------------------------------- 6. the clock is read again

describe('6. the clock is read when the check starts and before typing', () => {
  test('quiet hours that began meanwhile: nothing is typed or recorded', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const UTC: AlertClock = { timeZone: 'Etc/UTC', quietStartMin: 22 * 60, quietEndMin: 7 * 60 }
      const times = [at('2026-12-11T21:59:30Z'), at('2026-12-11T22:00:05Z')]
      let i = 0
      const sent = await r.tick(() => times[Math.min(i++, times.length - 1)]!, { clock: UTC })
      expect(sent).toEqual([])
      expect(await r.cardText('helperbot', id)).not.toContain('asked ')
    })
  })

  test('tickAll hands the check a clock, not the time the tick began', async () => {
    const src = await readFile(join(import.meta.dir, '..', 'src', 'commands', 'tick.ts'), 'utf8')
    expect(src).toContain('commitmentTick({ home: seeyouraiHome, agents, now: () => new Date(clock())')
  })
})

// ---------------------------------------------------------------- 7. the card changed in between

describe('7. each card is read again right before typing', () => {
  test('a date or an assignee changed since the plan: left out, nothing is typed or written', async () => {
    for (const change of ['snooze', 'assignee'] as const) {
      await rig(['helperbot'], async r => {
        const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
        const sent = await r.tick(at('2026-12-11T09:00:00Z'), {
          // While the plan is made, the owner moves the date, or gives it to the agent.
          people: async () => {
            const act = change === 'snooze' ? { action: 'snooze' as const, id, until: '2026-12-20' } : { action: 'edit' as const, id, assignee: ['@helperbot'] }
            await changeBoard(r.dir('helperbot'), act, at('2026-12-11T09:00:00Z'), '@human', { bot: 'helperbot' })
            return PEOPLE
          },
        })
        expect(sent).toEqual([])
        expect(await r.cardText('helperbot', id)).not.toContain('asked ')
        expect(readLedger(ledgerPath(r.home))).toEqual([])
      })
    }
  })
})

// ---------------------------------------------------------------- 8. an agent that cannot answer

describe('8. not while the agent cannot answer', () => {
  test('signed out or out of its plan, by the record the auth-health check keeps: nothing is sent', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const ctx = await r.ctx('helperbot')
      await mkdir(ctx.stateDir, { recursive: true })
      const outage = (kind: string) => ({ v: 1, outage: { key: 'k', kind, start: '2026-12-11T08:00:00Z', text: 'x', alerted: true }, pendingRecovery: null })
      await writeFile(join(ctx.stateDir, 'auth-health.json'), JSON.stringify(outage('authentication_failed')))
      const tick = (t: string) => r.tick(at(t), { cannotAnswer: undefined })
      expect(await tick('2026-12-11T09:00:00Z')).toEqual([])
      expect(r.logs.join('\n')).toContain('signed out')
      await writeFile(join(ctx.stateDir, 'auth-health.json'), JSON.stringify({ ...outage('rate_limit'), usageLimit: { ...outage('rate_limit').outage, resetsAt: '2026-12-11T12:00:00Z', chatAlerted: true } }))
      expect(await tick('2026-12-11T09:01:00Z')).toEqual([])
      expect(r.logs.join('\n')).toContain('out of its plan')
      // The limit has reset: asked.
      expect((await tick('2026-12-11T12:01:00Z')).length).toBe(1)
    })
  })
})

// ---------------------------------------------------------------- 9. who owes it, and the lists

describe('9. only what the owner owes leaves "Waiting on you"; nobody assigned is never asked', () => {
  const t = (o: Record<string, unknown>) => ({ id: 'HELP-1', title: 'x', status: 'To Do', assignee: ['@human'], labels: ['commitment'], dependencies: [], comments: [], ...o }) as never
  test('isWaitingOnYou, and every place that decides it', () => {
    expect(isWaitingOnYou(t({}))).toBe(false)
    expect(isWaitingOnYou(t({ assignee: ['@helperbot'], labels: ['commitment', 'needs-you'] }))).toBe(true)
    expect(isWaitingOnYou(t({ assignee: ['@helperbot'] }))).toBe(false)
    expect(isWaitingOnYou(t({ assignee: [], labels: ['commitment', 'needs-you'] }))).toBe(false)
    expect(waitingOnYou(t({}), 'helperbot')).toBe(false)
    // 15. The board's chip: a quiet "you" on the owner's commitment, "needs input" on a plain card for them.
    expect(chipLabel('@human', 'helperbot', undefined, isWaitingOnYou(t({})))).toBe('you')
    expect(whoTone(t({}), 'helperbot')).toBe('outline')
    expect(chipLabel('@human', 'helperbot', undefined, isWaitingOnYou(t({ labels: [] })))).toBe('needs input')
    expect(whoTone(t({ labels: [] }), 'helperbot')).toBe('warn')
  })

  test('a commitment with nobody assigned is not asked about, never as the agent\'s promise, and stays on Home', () => {
    const c = card({ assignee: [] })
    expect(cardNeed(c, at('2026-12-11T09:00:00Z'), 'Etc/UTC')).toMatchObject({ ask: false, why: expect.stringContaining('nobody') })
    expect(plan({ now: at('2026-12-11T09:00:00Z'), cards: [c] }).sends).toEqual([])
    const said = ownerCommitments([{ bot: 'helperbot', board: { statuses: c.statuses, tasks: [{ ...c, labels: c.labels }] } }])
    expect(said).toMatchObject([{ id: c.id, held: true }])
  })

  test('an agent-owed card goes to its assignee, on a shared board too; one whose assignee is not here waits', async () => {
    const now = at('2026-12-11T09:00:00Z')
    const shared = [agent('helperbot', { board: 'b-shared' }), agent('gardenbot', { board: 'b-shared' })]
    // Made from helperbot's chat, owed by gardenbot.
    const fromHelper = () => ({ ok: true as const, agent: 'helperbot', said: now, quote: 'x' })
    const c = card({ board: 'b-shared', assignee: ['@gardenbot'], title: 'Water the seedlings' })
    const p = plan({ now, cards: [c], agents: shared, verify: fromHelper })
    expect(p.sends.map(s => [s.agent, s.owner])).toEqual([['gardenbot', false]])
    expect(nudgePrompt(p.sends[0]!, now)).toContain('you promised it')
    // gardenbot cannot be typed to: it waits for gardenbot; helperbot is never told it promised it.
    expect(plan({ now, cards: [c], agents: [shared[0]!, { ...shared[1]!, ready: false }], verify: fromHelper }).sends).toEqual([])
    // gardenbot does not live here, or may not be asked: it waits.
    for (const agents of [[shared[0]!], [shared[0]!, { ...shared[1]!, allowed: false }]]) {
      const q = plan({ now, cards: [c], agents, verify: fromHelper })
      expect(q.sends).toEqual([])
      expect(q.waits.map(w => w.why).join()).toContain('its assignee is not an agent here')
    }
    // The daily limit is gardenbot's: helperbot's own prompt today does not hold it, gardenbot's does.
    const helperToday = [{ at: '2026-12-11T08:00:00Z', agent: 'helperbot', owner: false, state: 'asked' as const, cards: [] }]
    expect(plan({ now, cards: [c], agents: shared, verify: fromHelper, ledger: helperToday }).sends.length).toBe(1)
    expect(plan({ now, cards: [c], agents: shared, verify: fromHelper, ledger: [{ ...helperToday[0]!, agent: 'gardenbot' }] }).sends).toEqual([])
  })

  test('/api/board/work marks commitments, a peer\'s mark is kept, and `board summary` leaves them out of in progress', async () => {
    const board = { statuses: ['To Do', 'In Progress', 'Done'], tasks: [t({ status: 'In Progress' }), t({ id: 'HELP-2', labels: [], status: 'In Progress', assignee: ['@helperbot'] })] } as never
    const w = workOf('helperbot', board)
    expect(w.now.map(x => [x.id, x.commitment ?? false])).toEqual([['HELP-1', true], ['HELP-2', false]])
    const peer = parsePeerWork({ bots: [w] }, 'demo-host')!
    expect(peer[0]!.now[0]!.commitment).toBe(true)
    const { runBoard } = await import('../src/commands/board-cli.ts')
    const root = await mkdtemp(join(tmpdir(), 'syai-due-summary-'))
    try {
      await mkdir(join(root, 'bots'), { recursive: true })
      const out = await runBoard(['summary', '--json'], { home: root, env: {}, cwd: root, now: () => at('2026-12-11T09:00:00Z'), remote: async () => ({ bots: peer, hosts: [] }) })
      expect(JSON.parse(out.text).bots[0].inProgress.cards.map((x: { id: string }) => x.id)).toEqual(['HELP-2'])
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('a member never reads /api/board/waiting', async () => {
    const url = new URL('http://h/api/board/waiting')
    expect(memberAllows({ personId: MEMBER, agents: ['helperbot'] }, 'GET', url)).toBe(false)
    const ctx = { access: 'full', via: 'session', signIn: true, scope: 'member', person: { id: MEMBER, name: 'Pat', agents: ['helperbot'] } } as never
    const r = await boardRoutes(new Request(url.toString()), url, ctx, { seeyouraiHome: '/nonexistent', botsDir: '/nonexistent/bots', hasSession: async () => false } as never)
    expect(r!.status).toBe(403)
    const body = await r!.text()
    expect(body).not.toContain('commitments')
  })
})

// ---------------------------------------------------------------- 10. a bad ledger entry

describe('10. an unreadable time in the ledger', () => {
  test('is left out and said once; the pass goes on', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      await mkdir(join(r.home, '.watchdog'), { recursive: true })
      await writeFile(ledgerPath(r.home), JSON.stringify({ asks: [{ at: 'yesterday-ish', agent: 'helperbot', owner: true, state: 'asked', cards: [] }] }))
      expect((await r.tick(at('2026-12-11T09:00:00Z'))).length).toBe(1)
      await r.tick(at('2026-12-11T09:01:00Z'))
      expect(r.logs.filter(l => l.includes('no readable time')).length).toBe(1)
    })
  })
})

// ---------------------------------------------------------------- 11. the wording

describe('11. the prompt asks like a thoughtful colleague', () => {
  const now = at('2026-12-11T09:00:00Z')
  const send = (items: Partial<DueSend['items'][number]>[]): DueSend => ({
    agent: 'helperbot', owner: true, items: items.map((o, i) => ({
      board: 'b-help', id: `HELP-${i + 1}`, title: 'Book the electrician', due: '2026-12-11', expect: { due: '2026-12-11', assignee: ['@human'] }, owes: 'you', kind: 'first',
      said: at('2026-12-05T10:00:00Z'), quote: 'Next I have to book the electrician.', thread: 'main', entry: 'x', ...o,
    })),
  })
  test('how late, in words; "due today" leaves the owner the day; the thread, privately', () => {
    const text = nudgePrompt(send([{ due: '2026-12-11' }]), now)
    expect(text).toContain('due today (2026-12-11)')
    expect(text).toContain('the owner still has the day: ask how it is going, or whether they still plan to; do not treat it as late')
    expect(text).toContain('in chat thread "main"')
    expect(text).toContain('Ask in the chat thread it was said in')
    expect(text).toContain('only in a private chat with the owner, never where others can read it')
    const late = nudgePrompt(send([{ due: '2026-12-10' }, { due: '2026-12-08' }]), now)
    expect(late).toContain('due yesterday (2026-12-10)')
    expect(late).toContain('3 days overdue (2026-12-08)')
    expect(late).not.toContain('still has the day')
    expect(late).toContain('in one or two sentences, not as a list')
  })

  test('the quote is cut around the step, not at its start', () => {
    const long = `${'We talked about the garden, the fence, the paint and the weekend plans for a long while. '.repeat(3)}Anyway next I have to book the electrician for the shed before Friday. ${'And then lunch. '.repeat(5)}`
    const q = quoteAround(long, 'Book the electrician', 160)
    expect(q).toContain('book the electrician')
    expect(q.length).toBeLessThanOrEqual(162)
    expect(q.startsWith('"…')).toBe(true)
    expect(nudgePrompt(send([{ quote: long }]), now)).toContain('book the electrician for the shed')
    expect(quoteAround('short words', 'Book it', 160)).toBe('"short words"')
  })
})

// ---------------------------------------------------------------- 12. noise and cost

describe('12. a waiting card costs nothing and says so once', () => {
  test('quiet hours and the daily limit come before the owner check and any tmux call', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      let asks = 0
      const count = { ready: async () => { asks++; return true }, canType: async () => { asks++; return true }, people: async () => { asks++; return PEOPLE } }
      const UTC: AlertClock = { timeZone: 'Etc/UTC', quietStartMin: 22 * 60, quietEndMin: 7 * 60 }
      await r.tick(at('2026-12-11T03:00:00Z'), { ...count, clock: UTC })
      expect(asks).toBe(0)
      await r.commit('helperbot', 'own2', 'Renew the domain', '2026-12-11')
      await r.tick(at('2026-12-11T09:00:00Z'))
      // Today's message went: the other card costs no readiness or chat read for the rest of the day.
      for (const t of ['2026-12-11T09:01:00Z', '2026-12-11T15:00:00Z']) await r.tick(at(t), count)
      expect(asks).toBe(0)
    })
  })

  test('five held cards over a day of minutes: each said once, and a held card\'s message is read at most once an hour', async () => {
    await rig(['helperbot'], async r => {
      const ids: string[] = []
      for (let i = 0; i < 5; i++) ids.push(await r.commit('helperbot', `own${i}`, `Thing ${i}`, '2026-12-11'))
      const threadFile = join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl')
      const good = await readFile(threadFile, 'utf8')
      await writeFile(threadFile, '') // every message gone: all five are held
      const start = at('2026-12-11T09:00:00Z').getTime()
      for (let m = 0; m < 30; m++) await r.tick(new Date(start + m * 60_000))
      const before = r.logs.length
      expect(before).toBe(5)
      // The messages come back: within the hour they are not read again, so nothing is asked.
      await writeFile(threadFile, good)
      for (let m = 30; m < 59; m++) expect(await r.tick(new Date(start + m * 60_000))).toEqual([])
      expect(r.logs.length).toBe(before)
      // After the hour: read again, and asked.
      expect((await r.tick(new Date(start + 61 * 60_000))).length).toBe(1)
    })
  })
})

// ---------------------------------------------------------------- also: an agent moved to another board

describe('an agent moved to another board after its cards were made', () => {
  beforeEach(() => setBoardsRoot(null))
  test('the old board is not asked about by anyone, and nothing throws', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const root = join(r.home, 'boards')
      await mkdir(join(root, 'workshop', 'tasks'), { recursive: true })
      await writeFile(join(root, 'bot-spaces.json'), JSON.stringify({ bots: { helperbot: 'workshop' } }))
      setBoardsRoot(root)
      try {
        expect(await r.tick(at('2026-12-11T09:00:00Z'))).toEqual([])
        expect(r.logs.join('\n')).not.toContain('failed')
      } finally { setBoardsRoot(null) }
      // Moved back: asked as usual.
      expect((await r.tick(at('2026-12-11T09:05:00Z'))).length).toBe(1)
      expect(await r.cardText('helperbot', id)).toContain('for 2026-12-11 first')
      expect(waitingOnHuman([{ bot: 'helperbot', board: await loadBoard(r.dir('helperbot')) }])).toEqual([])
    })
  })
})

// ---------------------------------------------------------------- a stop, a wrong clock, a card id used again

describe('what a stop or a wrong clock leaves behind', () => {
  const ledgerOf = async (home: string) => JSON.parse(await readFile(ledgerPath(home), 'utf8')) as { asks: unknown[]; skip: Record<string, string>; checked: Record<string, string> }

  test('a skip written by a clock that was a year ahead does not silence the agent', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      expect(await r.tick(at('2027-12-11T09:00:00Z'), { deliver: async () => false })).toEqual([])
      expect((await ledgerOf(r.home)).skip.helperbot).toStartWith('2027-12-11T09:10')
      expect((await r.tick(at('2026-12-12T09:00:00Z'))).length).toBe(1)
    })
  })

  test('a held card checked by a clock that was ahead is checked again at once', async () => {
    await rig(['helperbot'], async r => {
      const id = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      const thread = join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl')
      const whole = await readFile(thread, 'utf8')
      await writeFile(thread, '')
      for (const t of ['2027-12-11T09:00:00Z', '2027-12-11T09:01:00Z']) expect(await r.tick(at(t))).toEqual([])
      expect(Object.values((await ledgerOf(r.home)).checked)[0]).toStartWith('2027-12-11')
      await writeFile(thread, whole)
      expect((await r.tick(at('2026-12-12T09:00:00Z')))[0]).toContain(id)
    })
  })

  test('the input box is looked at before the ledger entry: a stop there leaves no ask', async () => {
    await rig(['helperbot'], async r => {
      await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      let looks = 0
      const seen: number[] = []
      await r.tick(at('2026-12-11T09:00:00Z'), { canType: async () => { if (++looks === 2) seen.push(readLedger(ledgerPath(r.home)).length); return looks === 1 } })
      expect(seen).toEqual([0])
      expect((await r.tick(at('2026-12-11T09:11:00Z'))).length).toBe(1)
    })
  })

  test('a card id used again after its file was deleted does not inherit the old ask', async () => {
    await rig(['helperbot'], async r => {
      const old = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-11')
      expect((await r.tick(at('2026-12-11T09:00:00Z'))).length).toBe(1)
      await rm(await r.cardFile('helperbot', old))
      const next = await r.commit('helperbot', 'own2', 'Order the seeds', '2026-12-11')
      if (next === old) expect((await r.tick(at('2026-12-12T09:00:00Z')))[0]).toContain('Order the seeds')
      const planned = { board: 'b', id: 'HELP-1', title: 'x', status: 'To Do', statuses: ['To Do', 'Done'], labels: ['commitment'], assignee: ['@human'], due: '2026-12-11', nudges: [] }
      const ask = { at: '2026-12-11T09:00:00.000Z', agent: 'helperbot', owner: true, state: 'asked' as const, cards: [{ board: 'b', id: 'HELP-1', entry: 'asked 2026-12-11T09:00:00.000Z for 2026-12-11 first' }] }
      expect(withLedger([planned], [ask])[0]!.nudges).toHaveLength(1)
      expect(withLedger([planned], [{ ...ask, cards: [{ ...ask.cards[0]!, written: true }] }])[0]!.nudges).toHaveLength(0)
    })
  })
})
