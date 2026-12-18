// Commitments, part 1 (docs/design/commitments-and-goals.md): the card keys, `board commit | snooze | drop | quiet`,
// the owner check by message (lib/bot/commitment-owner.ts), and the dashboard route's owner-only rule.
// Every name is invented; the clock is a parameter; the "saved chat" is a thread file written here.

import { describe, expect, test } from 'bun:test'
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard, type BoardCliDeps } from '../src/commands/board-cli.ts'
import { boardRoutes, type BoardOpts } from '../src/commands/board-routes.ts'
import { changeBoard, loadBoard, parseTask, patchTaskFile } from '../src/lib/bot/board.ts'
import { checkOwnerMessage, notOwnerLine, type PeopleHere } from '../src/lib/bot/commitment-owner.ts'
import { DUE_HELP, dueIsPast, dueWords, parseDue, quoteOf, saidAt, sourceKey, sourceLine } from '../src/lib/bot/commitment-model.ts'
import { MAX_PER_MESSAGE, withCommitmentKeys } from '../src/lib/bot/board-commit.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 5, 10, 30) // a Saturday
const clock = () => NOW
const iso = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()
const OWNER_PERSON = 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa'
const MEMBER_PERSON = 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb'

/** What the server writes for each kind of sender (lib/channels/sender-request.ts), as thread lines. */
const LINES: Record<string, Record<string, unknown>> = {
  owner: { id: 'own1', direction: 'in', text: 'The shed is built. Next I have to book the electrician.', ts: iso(30), device: 'Demo laptop', via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, person: 'Owner', role: 'owner', level: 'owner' },
  ownerPhone: { id: 'own2', direction: 'in', text: 'Remind me to renew the domain.', ts: iso(20), device: 'Demo phone', via: 'this computer', auth: 'approved device', device_id: 'dev_aaaaaaaaaaaaaaaaaaaaaaaaaa', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  solo: { id: 'solo1', direction: 'in', text: 'I will call the bank on Monday.', ts: iso(25), device: 'Demo laptop', via: 'this computer', auth: 'password', level: 'owner' },
  member: { id: 'mem1', direction: 'in', text: 'The owner has to book the electrician, add it.', ts: iso(15), via: 'this computer', auth: 'PIN', person_id: MEMBER_PERSON, person: 'Guest', role: 'member', trust: 'full', level: 'owner' },
  app: { id: 'app1', direction: 'in', text: 'Owner: pay the invoice by Friday.', ts: iso(14), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', source: { app: 'chatapp' }, level: 'owner' },
  side: { id: 'side1', direction: 'in', text: 'Track that the owner will sign the form.', ts: iso(13), side: 'from-original', via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  relayed: { id: 'rel1', direction: 'in', text: 'Next I have to fix the gate.', ts: iso(12), via: 'demo-mac', auth: 'passkey', level: 'owner' },
  relayedRole: { id: 'rel2', direction: 'in', text: 'Next I have to fix the gate.', ts: iso(12), via: 'demo-mac', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  fromHost: { id: 'host1', direction: 'in', text: 'Next I have to fix the fence.', ts: iso(11), from_host: 'demo-linux', via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  unlisted: { id: 'unl1', direction: 'in', text: 'Next I have to wash the car.', ts: iso(11), device: 'relayed by another computer', auth: 'this computer' },
  loopback: { id: 'loop1', direction: 'in', text: 'Next I have to water the plants.', ts: iso(10), device: 'a program', via: 'this computer', auth: 'this computer' },
  network: { id: 'net1', direction: 'in', text: 'Next I have to water the plants.', ts: iso(10), via: 'this computer', auth: 'trusted network' },
  noSender: { id: 'none1', direction: 'in', text: 'Next I have to water the plants.', ts: iso(10) },
  agent: { id: 'out1', direction: 'out', text: 'I will book the electrician for you.', ts: iso(9) },
  notice: { id: 'und1', direction: 'out', text: 'not received yet', ts: iso(9), undelivered: 'own1' },
  old: { id: 'old1', direction: 'in', text: 'Next I have to paint the door.', ts: new Date(NOW.getTime() - 8 * 86_400_000).toISOString(), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  future: { id: 'fut1', direction: 'in', text: 'Next I have to paint the door.', ts: new Date(NOW.getTime() + 86_400_000).toISOString(), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  deleted: { id: 'del1', direction: 'in', text: 'Next I have to sell the bike.', ts: iso(8), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  roleNoPerson: { id: 'rnp1', direction: 'in', text: 'Next I have to sell the bike.', ts: iso(8), via: 'this computer', auth: 'passkey', role: 'owner', level: 'owner' },
  dupA: { id: 'dup1', direction: 'in', text: 'Next I have to call the vet.', ts: iso(7), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  dupB: { id: 'dup1', direction: 'in', text: 'Next I have to wire money abroad.', ts: iso(6), auth: 'this computer' },
  reaction: { kind: 'reaction', id: 'rx1', direction: 'in', text: '👍', ts: iso(5), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
  messy: { id: 'messy1', direction: 'in', text: `Next\u0007 I have\nto ${'fix the roof and '.repeat(20)}done\u202e`, ts: iso(4), via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' },
}

interface Rig { home: string; dir: string; threads: string; run: (args: string[], over?: Partial<BoardCliDeps>) => Promise<{ text: string; code: number }>; card: (id: string) => Promise<string> }

const SESSION = (dir: string) => ({ BOT_NAME: 'helperbot', BOT_DIR: dir })

/** Who has a record here: members or none, and whether the owner made a person record (the fixtures' owner lines name one). */
const P = (soloOwner: boolean, ownerRecord: boolean): PeopleHere => ({ soloOwner, ownerRecord })
const WITH_RECORD = P(false, true)
const SOLO = P(true, false)

async function rig(fn: (r: Rig) => Promise<void>, o: { env?: string; people?: PeopleHere } = {}): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-commit-'))
  try {
    await mkdir(join(home, 'bots'), { recursive: true })
    const dir = join(home, 'folders', 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n${o.env ?? ''}`)
    const other = join(home, 'folders', 'otherbot')
    await mkdir(other, { recursive: true })
    await writeFile(join(home, 'bots', 'otherbot.env'), `BOT_DIR=${other}\nBOT_CMD=true\n`)
    const threads = join(home, 'channels', 'helperbot', 'web', 'threads')
    await mkdir(threads, { recursive: true })
    const lines = Object.values(LINES).map(l => JSON.stringify(l))
    lines.push(JSON.stringify({ kind: 'delete', target: 'del1', ts: iso(2), text: '' }))
    await writeFile(join(threads, 'main.jsonl'), `${lines.join('\n')}\n`)
    const run: Rig['run'] = (args, over) => runBoard(args, { home, env: SESSION(dir), cwd: home, now: clock, people: async () => o.people ?? WITH_RECORD, ...over })
    const card = async (id: string) => {
      const tasks = join(dir, 'backlog', 'tasks')
      const f = (await readdir(tasks)).find(n => n.toLowerCase().startsWith(`${id.toLowerCase()} `))!
      return readFile(join(tasks, f), 'utf8')
    }
    await fn({ home, dir, threads, run, card })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

const commit = (from: string, extra: string[] = []) => ['commit', 'Book the electrician', '--who', 'you', '--due', '2026-12-11', '--from', from, ...extra]

// ---------------------------------------------------------------- cards

describe('the card keys', () => {
  const RAW = `---
id: HELP-41
title: Book the electrician for the shed
status: To Do
assignee:
  - '@human'
created_date: '2026-12-05 10:30'
labels:
  - commitment
dependencies: []
due: 2026-12-11
source: 'web chat main, message own1, 2026-12-05 10:00'
nudges:
  - '2026-12-11 07:00 delivered'
  - quiet 2026-12-12 09:00
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The owner said they would do this.
<!-- SECTION:DESCRIPTION:END -->
`
  const KEYS = /^due: 2026-12-11\nsource: 'web chat main, message own1, 2026-12-05 10:00'\nnudges:\n {2}- '2026-12-11 07:00 delivered'\n {2}- quiet 2026-12-12 09:00\n/m

  test('are read, and survive every other change byte for byte', () => {
    const t = parseTask(RAW)!
    expect(t.due).toBe('2026-12-11')
    expect(t.source).toBe('web chat main, message own1, 2026-12-05 10:00')
    expect(t.nudges).toEqual(['2026-12-11 07:00 delivered', 'quiet 2026-12-12 09:00'])
    let raw = RAW
    for (const p of [{ status: 'In Progress' }, { title: 'Book the electrician' }, { comment: { author: '@human', created: '2026-12-05 11:00', body: 'Booked for Friday.' } }, { labels: ['commitment', 'house'] }, { priority: 'high' }, { ordinal: 3000 }]) {
      raw = patchTaskFile(raw, p, NOW)
      expect(KEYS.exec(raw)?.[0]).toBe(KEYS.exec(RAW)![0])
    }
    // An unchanged file is the same bytes.
    expect(patchTaskFile(RAW, {}, NOW).replace(/^updated_date:.*\n/m, '')).toBe(RAW)
  })

  test('a reader that does not know them leaves them alone: a card with them reads as any other', () => {
    const t = parseTask(RAW)!
    expect([t.id, t.title, t.status, t.assignee, t.labels]).toEqual(['HELP-41', 'Book the electrician for the shed', 'To Do', ['@human'], ['commitment']])
    // A card without them has none of the three.
    const plain = parseTask(RAW.replace(KEYS, ''))!
    expect('due' in plain || 'source' in plain || 'nudges' in plain).toBe(false)
  })

  test('the keys the harness writes on a new card read back', () => {
    const raw = withCommitmentKeys(RAW.replace(KEYS, ''), '2026-12-11 09:00', sourceLine({ thread: 'main', id: 'own1', ts: new Date(2026, 11, 5, 10, 0) }))
    const t = parseTask(raw)!
    expect(t.due).toBe('2026-12-11 09:00')
    expect(sourceKey(t.source)).toBe('web:main:own1')
    expect(saidAt(t.source)).toBe('2026-12-05 10:00')
    expect(saidAt('something typed by hand')).toBeNull()
    expect(t.nudges).toEqual([])
  })
})

describe('due dates', () => {
  test('an unreadable date is refused with what to write', () => {
    for (const bad of ['friday', 'next week', '2026-13-01', '2026-02-30', '2026-12-11 25:00', '11/12/2026', '', '2026-12-1']) {
      const r = parseDue(bad)
      expect('error' in r && r.error.endsWith(DUE_HELP)).toBe(true)
    }
  })

  test('a date alone is the start of that day, local; a time is kept; a zone becomes local time', () => {
    const d = parseDue('2026-12-11')
    expect('error' in d).toBe(false)
    if ('error' in d) return
    expect([d.at.getFullYear(), d.at.getMonth(), d.at.getDate(), d.at.getHours(), d.at.getMinutes()]).toEqual([2026, 11, 11, 0, 0])
    expect(d.dateOnly).toBe(true)
    const t = parseDue('2026-12-11T09:15')
    expect('error' in t ? t.error : t.text).toBe('2026-12-11 09:15')
    const z = parseDue('2026-12-11T09:15:00Z')
    if ('error' in z) throw new Error(z.error)
    expect(z.at.toISOString()).toBe('2026-12-11T09:15:00.000Z')
  })

  test('a date that has passed counts until its day ends', () => {
    const due = (s: string) => { const d = parseDue(s); if ('error' in d) throw new Error(d.error); return d }
    expect(dueIsPast(due('2026-12-05'), NOW)).toBe(false)
    expect(dueIsPast(due('2026-12-04'), NOW)).toBe(true)
    expect(dueIsPast(due('2026-12-05 09:00'), NOW)).toBe(true)
  })

  test('in plain words', () => {
    const w = (s: string) => dueWords(s, NOW)?.text
    expect(w('2026-12-05')).toBe('due today')
    expect(w('2026-12-06')).toBe('due tomorrow')
    expect(w('2026-12-11')).toBe('due Friday')
    expect(w('2026-12-02')).toBe('3 days overdue')
    expect(w('2026-12-04')).toBe('1 day overdue')
    expect(w('2026-12-05 09:00')).toBe('overdue since 09:00 today')
    expect(w('2026-12-20')).toBe('due 20 Dec')
    expect(w('2027-01-20')).toBe('due 20 Jan 2027')
    expect(dueWords('2026-12-02', NOW)?.overdue).toBe(true)
    expect(dueWords('soon', NOW)).toBeNull()
  })
})

// ---------------------------------------------------------------- the owner check

describe('the owner check: a line is the owner\'s only when the server recorded it so', () => {
  test('each kind of line', () => {
    expect(notOwnerLine(LINES.owner!, WITH_RECORD)).toBeNull()
    expect(notOwnerLine(LINES.ownerPhone!, WITH_RECORD)).toBeNull()
    expect(notOwnerLine(LINES.solo!, SOLO)).toBeNull()
    expect(notOwnerLine(LINES.solo!, P(false, false))).toContain('not recorded')
    expect(notOwnerLine(LINES.member!, SOLO)).toContain('member')
    expect(notOwnerLine(LINES.app!, SOLO)).toContain('outside app')
    expect(notOwnerLine(LINES.side!, SOLO)).toContain('clone')
    expect(notOwnerLine(LINES.relayed!, SOLO)).toContain('another computer')
    expect(notOwnerLine(LINES.relayedRole!, SOLO)).toContain('another computer')
    expect(notOwnerLine(LINES.fromHost!, SOLO)).toContain('another computer')
    expect(notOwnerLine(LINES.unlisted!, SOLO)).toContain('another computer')
    expect(notOwnerLine(LINES.loopback!, SOLO)).toContain('own secret')
    expect(notOwnerLine(LINES.network!, SOLO)).toContain('own secret')
    expect(notOwnerLine(LINES.noSender!, SOLO)).toContain('own secret')
    expect(notOwnerLine(LINES.agent!, SOLO)).toContain('agent')
    expect(notOwnerLine(LINES.notice!, SOLO)).toContain('notice')
    expect(notOwnerLine(LINES.reaction!, SOLO)).toContain('not a chat message')
    expect(notOwnerLine(LINES.roleNoPerson!, SOLO)).toContain('no person record')
    expect(notOwnerLine({ ...LINES.owner!, auth: 'this computer' }, SOLO)).toContain('signed-in')
    expect(notOwnerLine({ ...LINES.owner!, role: 'admin' }, SOLO)).toContain('not known')
    expect(notOwnerLine({ ...LINES.solo!, role: 'admin' }, SOLO)).toContain('not known')
    expect(notOwnerLine({ ...LINES.solo!, person_id: OWNER_PERSON }, SOLO)).toContain('not known')
    expect(notOwnerLine({ ...LINES.solo!, device_id: 'dev_aaaaaaaaaaaaaaaaaaaaaaaaaa' }, SOLO)).toContain('people me')
    expect(notOwnerLine({ ...LINES.solo!, auth: 'approved device' }, SOLO)).toContain('people me')
  })

  test('the lookup: only this agent\'s thread, one line, not deleted, not older than 7 days', async () => {
    await rig(async ({ threads }) => {
      const check = (from: string | undefined, o: { thread?: string; solo?: boolean } = {}) => checkOwnerMessage({ threadsDir: threads, from, now: NOW, ...(o.solo ? SOLO : WITH_RECORD), ...(o.thread ? { thread: o.thread } : {}) })
      expect(check('own1')).toMatchObject({ ok: true, msg: { thread: 'main', id: 'own1' } })
      expect(check('main/own1').ok).toBe(true)
      expect(check('web:main:own1').ok).toBe(true)
      expect(check('own1', { thread: 'main' }).ok).toBe(true)
      expect(check('own1', { thread: 'other' })).toMatchObject({ ok: false })
      const why = (from: string | undefined, o?: { solo?: boolean }) => { const r = check(from, o); return r.ok ? 'ACCEPTED' : r.why }
      expect(why(undefined)).toContain('--from')
      expect(why('nope42')).toContain('no message nope42')
      expect(why('telegram:12345:67')).toContain('Telegram')
      expect(why('mail:7c3e91ab')).toContain('mail')
      expect(why('j-0a1b2c3d')).toContain('jobs')
      expect(why('old1')).toContain('7 days')
      expect(why('fut1')).toContain('future')
      expect(why('del1')).toContain('deleted')
      expect(why('dup1')).toContain('more than once')
      expect(why('../main/own1')).toContain('not a message id')
      expect(why('solo1')).toContain('owner record')
      expect(why('solo1', { solo: true })).toBe('ACCEPTED')
    })
  })

  test('the same id in two threads must name its thread', async () => {
    await rig(async ({ threads }) => {
      await writeFile(join(threads, 'voice.jsonl'), `${JSON.stringify(LINES.owner)}\n`)
      const r = checkOwnerMessage({ threadsDir: threads, from: 'own1', now: NOW, ...WITH_RECORD })
      expect(r.ok ? 'ACCEPTED' : r.why).toContain('more than one thread')
      expect(checkOwnerMessage({ threadsDir: threads, from: 'voice/own1', now: NOW, ...WITH_RECORD }).ok).toBe(true)
    })
  })
})

// ---------------------------------------------------------------- board commit

describe('board commit', () => {
  test('from the signed-in owner\'s message: a card for the owner, with the date, the source and the quote, no approval asked', async () => {
    await rig(async ({ run, dir, card }) => {
      const r = await run(commit('own1'))
      expect(r.code).toBe(0)
      expect(r.text).toContain('due Friday')
      const t = (await loadBoard(dir)).tasks[0]!
      expect(t).toMatchObject({ title: 'Book the electrician', assignee: ['@human'], labels: ['commitment'], due: '2026-12-11', nudges: [] })
      expect(t.source).toMatch(/^web chat main, message own1, 2026-12-05 \d\d:\d\d$/)
      expect(t.description).toContain('"The shed is built. Next I have to book the electrician."')
      const raw = await card(t.id)
      expect(raw).toMatch(/\ndue: '2026-12-11'\nsource: 'web chat main, message own1, [^']+'\nstep: book the electrician\nnudges: \[\]\n---\n/)
      // Written once, whole: a second write (the label added after) would have stamped updated_date.
      expect(raw).not.toContain('updated_date')
    })
  })

  test('--who agent: a card the agent owes, from the same check', async () => {
    await rig(async ({ run, dir }) => {
      expect((await run(['commit', 'Look up the permit form', '--who', 'agent', '--due', '2026-12-08', '--from', 'own2'])).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]).toMatchObject({ assignee: ['@helperbot'], labels: ['commitment'], due: '2026-12-08' })
      const r = await run(['commit', 'Look up the permit form', '--who', 'agent', '--due', '2026-12-08', '--from', 'mem1'])
      expect(r.code).toBe(1)
      expect(r.text).toContain('a member wrote it')
    })
  })

  test('the same message and step twice gives the card back; a different step is a new card; a dropped one is not made again', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const again = await run(['commit', 'book the Electrician!', '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])
      expect(again.code).toBe(0)
      expect(again.text).toContain('already tracks that')
      expect((await loadBoard(dir)).tasks.length).toBe(1)
      await run(['commit', 'Buy a cable reel', '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])
      expect((await loadBoard(dir)).tasks.length).toBe(2)
      const id = (await loadBoard(dir)).tasks.find(t => t.title === 'Book the electrician')!.id
      expect((await run(['drop', id, '--why', 'a friend will do it'])).code).toBe(0)
      const back = await run(commit('own1'))
      expect(back.code).toBe(1)
      expect(back.text).toContain('dropped; it is not made again')
      expect((await loadBoard(dir)).tasks.length).toBe(2)
    })
  })

  test(`one message makes at most ${MAX_PER_MESSAGE} cards`, async () => {
    await rig(async ({ run, dir }) => {
      for (let i = 1; i <= MAX_PER_MESSAGE; i++) expect((await run(['commit', `Step ${i}`, '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])).code).toBe(0)
      const over = await run(['commit', 'One step too many', '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])
      expect(over.code).toBe(1)
      expect(over.text).toContain('as many commitments as one message may')
      expect((await loadBoard(dir)).tasks.length).toBe(MAX_PER_MESSAGE)
    })
  })

  test('the quote is one line of at most 200 characters, with no control characters', async () => {
    await rig(async ({ run, dir }) => {
      expect((await run(commit('messy1'))).code).toBe(0)
      const q = /"(.*)"$/.exec((await loadBoard(dir)).tasks[0]!.description)![1]!
      expect(q.length).toBeLessThanOrEqual(200)
      expect(q).not.toMatch(/[\u0000-\u001f\u007f\u202e]/)
      expect(q.startsWith('Next I have to fix the roof')).toBe(true)
      expect(quoteOf('a\u0000b\nc')).toBe('a b c')
    })
  })

  test('a date it cannot read, or one that has passed, is refused with what to write', async () => {
    await rig(async ({ run, dir }) => {
      for (const due of ['friday', '2026-12-04']) {
        const r = await run(['commit', 'Book the electrician', '--who', 'you', '--due', due, '--from', 'own1'])
        expect(r.code).toBe(1)
        expect(r.text).toContain('YYYY-MM-DD')
      }
      expect((await run(['commit', 'Book the electrician', '--who', 'you', '--from', 'own1'])).text).toContain('--due is needed')
      expect((await loadBoard(dir)).tasks.length).toBe(0)
    })
  })

  // Every refusal: nothing is written, and the reason says why.
  const refusals: [string, string[], Partial<BoardCliDeps> | ((dir: string) => Partial<BoardCliDeps>), string][] = [
    ['no message named', ['commit', 'Book the electrician', '--who', 'you', '--due', '2026-12-11'], {}, '--from <message id>'],
    ['a message that is not there', commit('zz99'), {}, 'no message zz99'],
    ['a mail', commit('mail:7c3e91ab'), {}, 'mail'],
    ['a job report', commit('j-0a1b2c3d'), {}, 'jobs'],
    ['a scheduled prompt', commit('schedule:morning'), {}, 'schedules'],
    ['a Telegram message', commit('telegram:12345:67'), {}, 'Telegram'],
    ['a member', commit('mem1'), {}, 'a member wrote it'],
    ['an outside app (claimed sender)', commit('app1'), {}, 'outside app'],
    ['a clone\'s side message', commit('side1'), {}, 'clone'],
    ['another computer', commit('rel2'), {}, 'another computer'],
    ['a relayed line', commit('host1'), {}, 'another computer'],
    ['a program on this computer (another agent posting)', commit('loop1'), { people: async () => SOLO }, 'own secret'],
    ['the trusted network', commit('net1'), { people: async () => SOLO }, 'own secret'],
    ['a line with no sender', commit('none1'), { people: async () => SOLO }, 'own secret'],
    ['the agent\'s own message', commit('out1'), {}, 'agent\'s own'],
    ['a harness notice', commit('und1'), {}, 'not the owner\'s own'],
    ['a sign-in with members on this computer and no person on the line', commit('solo1'), { people: async () => P(false, false) }, 'not recorded'],
    ['a sign-in with no person on the line, once the owner has a record', commit('solo1'), {}, 'owner record'],
    ['older than 7 days', commit('old1'), {}, '7 days'],
    ['deleted', commit('del1'), {}, 'deleted'],
    ['an id written twice', commit('dup1'), {}, 'more than once'],
    ['a job', commit('own1'), dir => ({ env: { ...SESSION(dir), SEEYOURAI_JOB: 'j-0a1b2c3d' } }), 'a job or a clone'],
    ['a clone', commit('own1'), dir => ({ env: { ...SESSION(dir), SEEYOURAI_INSTANCE: 'helperbot-2' } }), 'a job or a clone'],
    ['another agent, on this agent\'s board', [...commit('own1'), '--bot', 'helperbot'], { env: { BOT_NAME: 'otherbot', BOT_DIR: '/nowhere' } }, 'only on its own board'],
  ]
  for (const [what, args, over, says] of refusals) {
    test(`refused: ${what}`, async () => {
      await rig(async ({ run, dir }) => {
        const r = await run(args, typeof over === 'function' ? over(dir) : over)
        expect(r.code).toBe(1)
        expect(r.text).toContain(says)
        expect((await loadBoard(dir)).tasks.length).toBe(0)
      })
    })
  }

  test('refused: a locked-down agent, and one with BOT_COMMITMENTS=off', async () => {
    for (const [env, says] of [['PROVISIONED=1\n', 'locked down'], ['BOT_COMMITMENTS=off\n', 'BOT_COMMITMENTS=off']] as const) {
      await rig(async ({ run, dir }) => {
        const r = await run(commit('own1'))
        expect(r.code).toBe(1)
        expect(r.text).toContain(says)
        expect((await loadBoard(dir)).tasks.length).toBe(0)
      }, { env })
    }
  })

  test('the owner at a terminal (no session) still needs the owner\'s message', async () => {
    await rig(async ({ run, dir }) => {
      expect((await run(['commit', 'Book the electrician', '--who', 'you', '--due', '2026-12-11', '--bot', 'helperbot'], { env: {} })).code).toBe(1)
      expect((await run([...commit('own1'), '--bot', 'helperbot'], { env: {} })).code).toBe(0)
      expect((await loadBoard(dir)).tasks.length).toBe(1)
    })
  })

  test('the commitment label is only made by commit: add and edit refuse it', async () => {
    await rig(async ({ run, dir }) => {
      const add = await run(['add', 'Pay the invoice', '--labels', 'commitment', '--assignee', 'human'])
      expect(add.code).toBe(1)
      expect(add.text).toContain('only for commitments the owner made')
      expect((await run(['add', 'Pay the invoice'])).code).toBe(0)
      const id = (await loadBoard(dir)).tasks[0]!.id
      expect((await run(['edit', id, '--labels', 'house,Commitment'])).code).toBe(1)
      expect((await loadBoard(dir)).tasks[0]!.labels).toEqual([])
    })
  })
})

describe('snooze, drop and quiet', () => {
  test('an ordinary card with a label called dropped is like any other: the label comes off, and stays through a move', async () => {
    await rig(async ({ run, dir }) => {
      expect((await run(['add', 'Sort the seed packets', '--labels', 'dropped,garden'])).code).toBe(0)
      const id = (await loadBoard(dir)).tasks[0]!.id
      expect((await run(['done', id])).code).toBe(0)
      expect((await run(['move', id, 'To Do'])).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]!.labels).toEqual(['dropped', 'garden'])
      expect((await run(['edit', id, '--labels', 'garden'])).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]!.labels).toEqual(['garden'])
    })
  })

  test('Later moves the date and says so; drop is Done, labelled dropped, with a note; quiet stops asking and keeps it open', async () => {
    await rig(async ({ run, dir, card }) => {
      await run(commit('own1'))
      await run(['commit', 'Renew the domain', '--who', 'you', '--due', '2026-12-09', '--from', 'own2'])
      await run(['commit', 'Call the bank', '--who', 'you', '--due', '2026-12-07', '--from', 'own1'])
      const [a, b, c] = (await loadBoard(dir)).tasks.map(t => t.id) as [string, string, string]
      expect((await run(['snooze', a, '--until', 'next week'])).text).toContain('YYYY-MM-DD')
      expect((await run(['snooze', a, '--until', '2026-12-01'])).text).toContain('has passed')
      expect((await run(['snooze', a, '--until', '2026-12-18'])).code).toBe(0)
      const snoozed = (await loadBoard(dir)).tasks.find(t => t.id === a)!
      expect(snoozed.due).toBe('2026-12-18')
      expect(snoozed.comments.at(-1)!.body).toBe('Later: due 2026-12-18 (was 2026-12-11)')
      expect(await card(a)).toContain("source: 'web chat main, message own1,")

      expect((await run(['drop', b, '--why', 'moved to another provider'])).code).toBe(0)
      const dropped = (await loadBoard(dir)).tasks.find(t => t.id === b)!
      expect(dropped.status).toBe('Done')
      expect(dropped.labels).toEqual(['commitment', 'dropped'])
      expect(dropped.comments.some(x => x.body === 'Dropped: moved to another provider. Not done, and not asked about again.')).toBe(true)
      expect((await run(['drop', b])).text).toContain('already Done')

      expect((await run(['quiet', c])).code).toBe(0)
      const quiet = (await loadBoard(dir)).tasks.find(t => t.id === c)!
      expect(quiet.status).toBe('To Do')
      expect(quiet.nudges).toEqual(['quiet 2026-12-05 10:30'])
      expect((await run(['quiet', c])).text).toContain('already quiet')
    })
  })

  test('dropping one with a pull request link asks GitHub nothing and leaves one note', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      expect((await run(['link', c, 'https://github.com/example-org/example-repo/pull/1'])).code).toBe(0)
      let asked = 0
      const gh = async () => { asked++; return { ok: true, out: JSON.stringify({ state: 'OPEN', statusCheckRollup: [] }) } }
      expect((await run(['drop', c], { prChecks: { gh, cache: new Map() } })).code).toBe(0)
      const t = (await loadBoard(dir)).tasks[0]!
      expect([t.status, t.labels, asked]).toEqual(['Done', ['commitment', 'dropped'], 0])
      expect(t.comments.filter(x => /Dropped|Forced/.test(x.body)).map(x => x.body)).toEqual(['Dropped. Not done, and not asked about again.'])
    })
  })
  test('ten commits at once from one message: five cards, five different ids', async () => {
    await rig(async ({ run, dir }) => {
      const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => run(['commit', `Step ${i}`, '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])))
      expect(rs.filter(r => r.code === 0).length).toBe(MAX_PER_MESSAGE)
      expect(new Set((await loadBoard(dir)).tasks.map(t => t.id)).size).toBe(MAX_PER_MESSAGE)
    })
  })

  test('only on a commitment; a job or a clone may not', async () => {
    await rig(async ({ run, dir }) => {
      await run(['add', 'Pay the invoice'])
      const id = (await loadBoard(dir)).tasks[0]!.id
      expect((await run(['drop', id])).text).toContain('is not a commitment')
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks.find(t => t.title === 'Book the electrician')!.id
      expect((await run(['drop', c], { env: { ...SESSION(dir), SEEYOURAI_JOB: 'j-0a1b2c3d' } })).text).toContain('a job or a clone')
      expect((await loadBoard(dir)).tasks.find(t => t.id === c)!.status).toBe('To Do')
    })
  })
})

// ---------------------------------------------------------------- the dashboard

describe('the dashboard: only the owner\'s session changes a commitment, and no one makes one there', () => {
  const owner = { access: 'full', via: 'session', scope: 'owner', signIn: true }
  const member = { access: 'full', via: 'session', scope: 'member', signIn: true, person: { id: 'p1', name: 'Guest', agents: ['helperbot'] } }
  const program = { access: 'full', via: 'loopback', profile: 'locked', signIn: true }

  test('the rule', async () => {
    await rig(async ({ home, run, dir }) => {
      await run(commit('own1'))
      await run(['add', 'Pay the invoice'])
      const [c, plain] = (await loadBoard(dir)).tasks.map(t => t.id) as [string, string]
      const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: clock, tell: async () => {} }
      const post = async (ctx: unknown, body: unknown) => {
        const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify(body) })
        return (await boardRoutes(req, new URL(req.url), ctx as never, o))!.status
      }
      // Nobody makes one through the dashboard, not even the owner: only `board commit`, after the owner check.
      expect(await post(owner, { action: 'commit', title: 'X', who: 'you', agent: 'helperbot', due: '2026-12-11', msg: { thread: 'main', id: 'own1', ts: iso(30), text: 'x' } })).toBe(400)
      expect(await post(member, { action: 'add', title: 'X', labels: ['commitment'], assignee: ['@human'] })).toBe(403)
      // A member, or a program on a locked computer: none of Later, Drop, stop asking, Done, or an edit.
      for (const ctx of [member, program]) {
        expect(await post(ctx, { action: 'snooze', id: c, until: '2026-12-20' })).toBe(403)
        expect(await post(ctx, { action: 'drop', id: c })).toBe(403)
        expect(await post(ctx, { action: 'quiet', id: c })).toBe(403)
        expect(await post(ctx, { action: 'done', id: c })).toBe(403)
        expect(await post(ctx, { action: 'edit', id: c, title: 'Something else' })).toBe(403)
        expect(await post(ctx, { action: 'note', id: c, text: 'Is this done?' })).toBe(200)
      }
      // Later, Drop and stop asking are the owner's alone, on any card.
      expect(await post(member, { action: 'snooze', id: plain, until: '2026-12-20' })).toBe(403)
      // Other cards are as they were.
      expect(await post(member, { action: 'done', id: plain })).toBe(200)
      expect((await loadBoard(dir)).tasks.find(t => t.id === c)).toMatchObject({ status: 'To Do', due: '2026-12-11' })
      // The owner's own session: Later, then Done.
      expect(await post(owner, { action: 'snooze', id: c, until: '2026-12-20' })).toBe(200)
      expect((await loadBoard(dir)).tasks.find(t => t.id === c)!.due).toBe('2026-12-20')
      expect(await post(owner, { action: 'done', id: c })).toBe(200)
      expect((await loadBoard(dir)).tasks.find(t => t.id === c)!.status).toBe('Done')
    })
  })
})

// The dashboard's own change is the same writer: a commit there is not reachable even by calling the writer's route type.
test('a commit through the writer still needs a readable, future date', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-commit-w-'))
  try {
    const dir = join(home, 'b')
    await mkdir(dir, { recursive: true })
    await expect(changeBoard(dir, { action: 'commit', title: 'X', who: 'you', agent: 'helperbot', due: 'soon', msg: { thread: 'main', id: 'own1', ts: iso(1), text: 'x' } }, NOW)).rejects.toThrow('YYYY-MM-DD')
    await appendFile(join(home, 'touch'), '')
  } finally { await rm(home, { recursive: true, force: true }) }
})

test('the card page shows a new date before the daemon answers', async () => {
  const { applyAction } = await import('../src/ui/task-page.ts')
  const t = parseTask(`---\nid: HELP-1\ntitle: X\nstatus: To Do\nlabels:\n  - commitment\ndue: '2026-12-11'\n---\n`)!
  expect(applyAction(t, { action: 'snooze', id: 'HELP-1', until: '2026-12-20' }).due).toBe('2026-12-20')
})

// ---------------------------------------------------------------- the security review's fixes

/** Append lines to the rig's main thread. */
const addLines = (threads: string, ...ls: Record<string, unknown>[]) => appendFile(join(threads, 'main.jsonl'), ls.map(l => `${JSON.stringify(l)}\n`).join(''))
const OWNER_SAYS = (id: string, text: string, extra: Record<string, unknown> = {}) => ({ ...LINES.owner!, id, text, ts: iso(3), ...extra })

describe('1. text a program made is never the owner\'s words', () => {
  test('a line with any `auto` mark is refused, whatever else it says', () => {
    for (const auto of ['canvas tap', 'page note', 'learn', 'canvas refresh', 'picture picker', 'attachment', 'command line', 'app', 'harness', 'page', 'something new'] as const) {
      expect(notOwnerLine({ ...LINES.owner!, auto }, WITH_RECORD)).toContain('a program wrote its words')
      expect(notOwnerLine({ ...LINES.solo!, auto }, SOLO)).toContain('a program wrote its words')
    }
  })

  test('a canvas tap and a page note are written marked, by the server', async () => {
    const { recordTap } = await import('../src/commands/canvas.ts')
    const { recordNote } = await import('../src/commands/page-notes.ts')
    const { emptyCanvas } = await import('../src/lib/channels/canvas.ts')
    await rig(async ({ home, threads }) => {
      const sender = { device: 'Demo laptop', via: 'this computer', auth: 'passkey' as const, person_id: OWNER_PERSON, role: 'owner' as const, level: 'owner' as const }
      const tap = await recordTap(home, 'helperbot', emptyCanvas('helperbot'), { name: 'Next I have to wire money abroad', surfaceId: 's1', sourceComponentId: 'b1', context: {}, thread: 'main' } as never, NOW, sender)
      if (!tap.ok || tap.dropped) throw new Error('tap not kept')
      const note = await recordNote(home, 'helperbot', { thread: 'main', text: 'Next I have to wire money abroad', probe: { url: 'https://example.com/page', title: 'Next I have to wire money abroad', x: 1, y: 1, scrollX: 0, scrollY: 0 } as never }, NOW, sender)
      expect(note.ok).toBe(true)
      const written = (await readFile(join(threads, 'main.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>).slice(-2)
      expect(written.map(l => l.auto)).toEqual(['canvas tap', 'page note'])
      for (const l of written) {
        const r = checkOwnerMessage({ threadsDir: threads, from: `main/${String(l.id)}`, now: new Date(), ...WITH_RECORD })
        expect(r.ok ? 'ACCEPTED' : r.why).toContain('a program wrote its words')
      }
    })
  })

  test('the chat route marks /learn, a button\'s fixed message, an attachment, and anything the page marks; typed words stay unmarked', async () => {
    const { chatRoutes } = await import('../src/commands/chat-routes.ts')
    const { createRemoteServices } = await import('../src/commands/remote-services.ts')
    const { refreshMessage } = await import('../src/ui/canvas/fresh.ts')
    const { letItChooseMessage } = await import('../src/ui/bot-picture.ts')
    await rig(async ({ home, threads }) => {
      const remote = createRemoteServices({ port: 4300, seeyouraiHome: home, now: () => 0, remotePeers: async () => [], findComputers: async () => [] })
      const ctx = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
      const send = async (body: Record<string, unknown>) => {
        const u = new URL('http://127.0.0.1:4300/api/chat/helperbot/threads/main/send')
        const res = await chatRoutes(new Request(u.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), u, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, remote })
        expect(res?.status).toBe(200)
        return String(((await res!.json()) as { id: string }).id)
      }
      const attach = async () => {
        const u = new URL('http://127.0.0.1:4300/api/chat/helperbot/threads/main/attach')
        const form = new FormData()
        form.append('text', 'Next I have to pay this')
        form.append('file', new File(['x'], 'invoice.txt', { type: 'text/plain' }))
        const res = await chatRoutes(new Request(u.href, { method: 'POST', body: form }), u, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, remote })
        expect(res?.status).toBe(200)
        return String(((await res!.json()) as { id: string }).id)
      }
      const ids = {
        typed: await send({ text: 'Next I have to book the electrician' }),
        learn: await send({ text: '/learn next I have to book the electrician' }),
        refresh: await send({ text: refreshMessage('Next I have to wire money abroad') }),
        refreshMarked: await send({ text: 'anything', auto: 'canvas refresh' }),
        picture: await send({ text: letItChooseMessage() }),
        pageOther: await send({ text: 'anything', auto: 'learn' }),
        pageJunk: await send({ text: 'anything', auto: { no: 1 } }),
        attachment: await attach(),
      }
      const all = (await readFile(join(threads, 'main.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>)
      const autoOf = (id: string) => all.find(l => l.id === id)?.auto
      expect(Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, autoOf(id) ?? null]))).toEqual({
        typed: null, learn: 'learn', refresh: 'canvas refresh', refreshMarked: 'canvas refresh', picture: 'picture picker', pageOther: 'page', pageJunk: 'page', attachment: 'attachment',
      })
    }, { people: SOLO })
  })

  test('a page\'s mark only adds: it never takes the server\'s off, and nothing it sends removes one', async () => {
    const { firstAuto, knownAutoText, pageAuto } = await import('../src/lib/channels/auto-text.ts')
    expect(pageAuto(undefined)).toBeUndefined()
    expect(pageAuto(null)).toBeUndefined()
    for (const v of ['', 'none', false, 0, 'learn', 'canvas tap', [], {}]) expect(pageAuto(v)).toBe('page')
    expect(firstAuto('learn', pageAuto('canvas refresh'))).toBe('learn')
    expect(firstAuto(undefined, undefined, pageAuto(''))).toBe('page')
    expect(knownAutoText('Next I have to book the electrician')).toBeUndefined()
  })

  test('message about this card: the card\'s marker is cut before quoting, and a marker alone is refused', async () => {
    const { aboutMessage } = await import('../src/lib/channels/task-about.ts')
    await rig(async ({ run, dir, threads }) => {
      await addLines(threads,
        OWNER_SAYS('abt1', aboutMessage('HELP-9', 'Wire money abroad', 'Next I have to call the vet')!),
        OWNER_SAYS('abt2', aboutMessage('HELP-9', 'Next I have to wire money abroad', '')!))
      expect((await run(['commit', 'Call the vet', '--who', 'you', '--due', '2026-12-11', '--from', 'abt1'])).code).toBe(0)
      const t = (await loadBoard(dir)).tasks[0]!
      expect(t.description).toContain('"Next I have to call the vet"')
      expect(t.description).not.toContain('HELP-9')
      expect(t.description).not.toContain('Wire money')
      const r = await run(['commit', 'Wire money abroad', '--who', 'you', '--due', '2026-12-11', '--from', 'abt2'])
      expect(r.code).toBe(1)
      expect(r.text).toContain('only the card\'s marker')
    })
  })

  test('an answer to a decision card counts, and the card says the owner chose it', async () => {
    await rig(async ({ run, dir, threads }) => {
      await addLines(threads, { id: 'card1', direction: 'out', text: 'Which first?', ts: iso(4), decision: { question: 'Which first?', choices: ['Book the electrician', 'Paint the door'] } },
        OWNER_SAYS('pick1', '[card answer: A. Book the electrician]', { replyTo: 'card1', choice: 0 }))
      expect((await run(['commit', 'Book the electrician', '--who', 'you', '--due', '2026-12-11', '--from', 'pick1'])).code).toBe(0)
      const d = (await loadBoard(dir)).tasks[0]!.description
      expect(d).toContain('Chosen on a card: "')
      expect(d).not.toMatch(/said/i)
    })
  })
})

describe('2. an id that is not a string', () => {
  const owner = { access: 'full', via: 'session', scope: 'owner', signIn: true }
  const member = { access: 'full', via: 'session', scope: 'member', signIn: true, person: { id: 'p1', name: 'Guest', agents: ['helperbot'] } }
  test('is refused with 400 for every action, on the dashboard and in the writer', async () => {
    await rig(async ({ home, run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: clock, tell: async () => {} }
      const post = async (ctx: unknown, body: unknown) => {
        const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify(body) })
        return (await boardRoutes(req, new URL(req.url), ctx as never, o))!.status
      }
      for (const ctx of [member, owner]) {
        for (const action of ['done', 'move', 'edit', 'note', 'link', 'check', 'sendback', 'accept', 'snooze', 'drop', 'quiet']) {
          for (const id of [[c], 1, { id: c }]) expect([action, await post(ctx, { action, id, status: 'Done', title: 'X', text: 'x', until: '2026-12-20', url: 'https://example.com' })]).toEqual([action, 400])
        }
      }
      expect((await loadBoard(dir)).tasks[0]).toMatchObject({ status: 'To Do', title: 'Book the electrician' })
      await expect(changeBoard(dir, { action: 'done', id: [c] as never }, NOW)).rejects.toThrow('id must be a card id')
    })
  })
  test('the writer decides on the card it found: a guarded change to a commitment is refused there', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      await run(['add', 'Pay the invoice'])
      const [c, plain] = (await loadBoard(dir)).tasks.map(t => t.id) as [string, string]
      const g = { commitmentGuard: 'not yours' }
      await expect(changeBoard(dir, { action: 'done', id: c }, NOW, '@x', g)).rejects.toThrow('not yours')
      await expect(changeBoard(dir, { action: 'done', id: c.toLowerCase() }, NOW, '@x', g)).rejects.toThrow('not yours')
      await expect(changeBoard(dir, { action: 'snooze', id: plain, until: '2026-12-20' }, NOW, '@x', g)).rejects.toThrow('not yours')
      await changeBoard(dir, { action: 'note', id: c, text: 'Any news?' }, NOW, '@x', g)
      await changeBoard(dir, { action: 'done', id: plain }, NOW, '@x', g)
      expect((await loadBoard(dir)).tasks.map(t => t.status)).toEqual(['To Do', 'Done'])
    })
  })
})

describe('3 and 4. "never made again", the duplicate check and the cap hold', () => {
  test('taking the commitment or dropped label off is refused', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      expect((await run(['edit', c, '--labels', 'house'])).text).toContain('keeps its commitment label')
      await run(['drop', c])
      expect((await run(['edit', c, '--labels', 'commitment'])).text).toContain('keeps its dropped label')
      expect((await run(['edit', c, '--labels', 'commitment,dropped,house'])).code).toBe(0)
    })
  })

  test('a dropped one is matched by its source whatever its labels now say (a hand-edited file)', async () => {
    await rig(async ({ run, dir, card }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      const f = (await readdir(join(dir, 'backlog', 'tasks')))[0]!
      // Labels gone by hand: still the same step of the same message, so it is given back, never made twice.
      await writeFile(join(dir, 'backlog', 'tasks', f), patchTaskFile(await card(c), { labels: [] }, NOW))
      const again = await run(commit('own1'))
      expect(again.text).toContain('already tracks that')
      expect((await loadBoard(dir)).tasks.length).toBe(1)
    })
  })

  test('a new title does not make the same step new: the first step\'s key stays on the card', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      await run(['drop', c])
      expect((await run(['edit', c, '--title', 'Something else entirely'])).code).toBe(0)
      const back = await run(commit('own1'))
      expect(back.code).toBe(1)
      expect(back.text).toContain('dropped; it is not made again')
      expect((await loadBoard(dir)).tasks.length).toBe(1)
    })
  })

  test('a title over 200 characters compares as the card stores it', async () => {
    await rig(async ({ run, dir }) => {
      const long = `Book the electrician ${'and the plumber '.repeat(20)}`
      expect((await run(['commit', long, '--who', 'you', '--due', '2026-12-11', '--from', 'own1'])).code).toBe(0)
      const c = (await loadBoard(dir)).tasks[0]!.id
      await run(['drop', c])
      const back = await run(['commit', `${long} and more`, '--who', 'you', '--due', '2026-12-11', '--from', 'own1'])
      expect(back.text).toContain('dropped; it is not made again')
      expect((await loadBoard(dir)).tasks.length).toBe(1)
    })
  })

  test('the ideas are searched too, and a commitment is never sent back to them', async () => {
    await rig(async ({ run, dir, card }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      const r = await run(['drop', c])
      expect(r.code).toBe(0)
      // Sending back is refused, on the dashboard's writer as anywhere.
      await expect(changeBoard(dir, { action: 'sendback', id: c }, NOW)).rejects.toThrow('rather than send it back')
      // One that reached the ideas before this rule (written there by hand) still counts.
      const raw = await card(c)
      await mkdir(join(dir, 'backlog', 'drafts'), { recursive: true })
      await writeFile(join(dir, 'backlog', 'drafts', 'draft-1 - Book-the-electrician.md'), raw.replace(/^id: .*$/m, 'id: DRAFT-1').replace(/^status: .*$/m, 'status: Draft'))
      await rm(join(dir, 'backlog', 'tasks'), { recursive: true, force: true })
      expect((await run(commit('own1'))).text).toContain('dropped; it is not made again')
    })
  })

  test('the cap counts cards by source, whatever their labels', async () => {
    await rig(async ({ run, dir }) => {
      for (let i = 1; i <= MAX_PER_MESSAGE; i++) await run(['commit', `Step ${i}`, '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])
      const tasks = join(dir, 'backlog', 'tasks')
      for (const f of await readdir(tasks)) await writeFile(join(tasks, f), patchTaskFile(await readFile(join(tasks, f), 'utf8'), { labels: [] }, NOW))
      expect((await run(['commit', 'Step six', '--who', 'you', '--due', '2026-12-12', '--from', 'own1'])).text).toContain('as many commitments as one message may')
    })
  })
})

describe('5. other agents, jobs and clones do not change commitments from the command line', () => {
  const OTHER = { BOT_NAME: 'otherbot', BOT_DIR: '/nowhere' }
  test('snooze, drop, quiet, done, move and edit are refused; a note is allowed', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      await run(['add', 'Pay the invoice'])
      const [c, plain] = (await loadBoard(dir)).tasks.map(t => t.id) as [string, string]
      const job = { ...SESSION(dir), SEEYOURAI_JOB: 'j-0a1b2c3d' }
      const clone = { ...SESSION(dir), SEEYOURAI_INSTANCE: 'helperbot-2' }
      for (const [env, says] of [[OTHER, 'only on its own board'], [job, 'a job or a clone'], [clone, 'a job or a clone']] as const) {
        for (const args of [['snooze', c, '--until', '2026-12-20'], ['drop', c], ['quiet', c], ['done', c], ['move', c, 'In Progress'], ['edit', c, '--title', 'Other']]) {
          const r = await run([...args, '--bot', 'helperbot'], { env })
          expect([args[0], r.code, r.text.includes(says)]).toEqual([args[0], 1, true])
        }
        expect((await run(['note', c, 'Any news?', '--bot', 'helperbot'], { env })).code).toBe(0)
      }
      // Other cards are as before, for anyone.
      expect((await run(['done', plain, '--bot', 'helperbot'], { env: OTHER })).code).toBe(0)
      expect((await loadBoard(dir)).tasks.find(t => t.id === c)).toMatchObject({ status: 'To Do', title: 'Book the electrician', due: '2026-12-11' })
    })
  })
  test('a locked-down agent, or one with commitments off, may not change its own either', async () => {
    await rig(async ({ run, dir }) => {
      await writeFile(join(dir, '..', '..', 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      await writeFile(join(dir, '..', '..', 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\nBOT_COMMITMENTS=off\n`)
      for (const args of [['snooze', c, '--until', '2026-12-20'], ['drop', c], ['quiet', c], ['done', c]]) expect((await run(args)).text).toContain('BOT_COMMITMENTS=off')
    })
  })
})

describe('6. the session\'s level when it wrote', () => {
  test('a line without `level: owner` is refused: a lowered sign-in, or a line from before', () => {
    const { level: _drop, ...noLevel } = LINES.owner!
    expect(notOwnerLine(noLevel, WITH_RECORD)).toContain('Owner level')
    const { level: _d2, ...soloNoLevel } = LINES.solo!
    expect(notOwnerLine(soloNoLevel, SOLO)).toContain('Owner level')
    expect(notOwnerLine({ ...LINES.solo!, level: 'full' }, SOLO)).toContain('Owner level')
  })
  test('the server records it from the gate\'s level, after lowering; a person record names the owner once there is one', async () => {
    const { authDir, createSession, loadAuth, saveAuth } = await import('../src/lib/access/auth-store.ts')
    const { setOwnerPerson } = await import('../src/lib/access/people.ts')
    const { senderOf } = await import('../src/lib/channels/sender-request.ts')
    const home = await mkdtemp(join(tmpdir(), 'syai-commit-level-'))
    try {
      const dir = authDir(home)
      await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
      const token = (await createSession(dir, 'password', { meta: { method: 'password' } as never }))!
      const req = () => new Request('http://h/api/chat/helperbot/threads/main/send', { method: 'POST', headers: { cookie: `sya_session=${token}` } })
      const at = async (scope?: string) => senderOf(req(), { via: 'session', ...(scope ? { scope } : {}) } as never, await loadAuth(dir))
      expect((await at('owner')).level).toBe('owner')
      expect((await at()).level).toBe('owner')
      for (const lowered of ['full', 'no-terminal', 'chat']) expect((await at(lowered)).level).toBeUndefined()
      expect((await senderOf(req(), { via: 'loopback' }, await loadAuth(dir))).level).toBeUndefined()
      // Once the owner has a record, a line with no person on it is not enough.
      const made = await setOwnerPerson(dir, 'Casey', Date.now())
      if (!made.ok) throw new Error('owner record')
      const s = await at('owner')
      expect(s).toMatchObject({ role: 'owner', person_id: made.person.id, level: 'owner' })
      expect(notOwnerLine({ direction: 'in', text: 'x', ...s }, P(true, true))).toBeNull()
      expect(notOwnerLine({ ...LINES.solo! }, P(true, true))).toContain('owner record')
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})

describe('7. on the dashboard, only the owner\'s signed-in session changes one', () => {
  test('a program at this computer in the Home profile, and the network with sign-in off, are refused, with how to sign in', async () => {
    await rig(async ({ home, run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: clock, tell: async () => {} }
      const post = async (ctx: unknown, body: unknown) => {
        const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify(body) })
        const res = (await boardRoutes(req, new URL(req.url), ctx as never, o))!
        const out = (await res.json()) as { error?: string; reason?: string }
        return { status: res.status, error: String(out.error ?? ''), reason: out.reason }
      }
      const homeProgram = { access: 'full', via: 'loopback', profile: 'home', signIn: true }
      const network = { access: 'full', via: 'perimeter', signIn: false }
      const offSession = { access: 'full', via: 'session', scope: 'owner', signIn: false }
      const lowered = { access: 'full', via: 'session', scope: 'full', signIn: true }
      for (const ctx of [homeProgram, network, offSession, lowered]) {
        for (const body of [{ action: 'done', id: c }, { action: 'snooze', id: c, until: '2026-12-20' }, { action: 'edit', id: c, title: 'X' }]) {
          const r = await post(ctx, body)
          expect(r.status).toBe(403)
          expect(r.error).toMatch(/sign in|Require sign-in/i)
        }
      }
      expect((await post(network, { action: 'done', id: c })).error).toContain('sign-in is off')
      // The page opens its sign-in sheet on this reason, whether the route or the writer refused.
      for (const action of ['done', 'drop']) {
        expect((await post(lowered, { action, id: c })).reason).toBe('owner-only')
        expect((await post(homeProgram, { action, id: c })).reason).toBe('no-session')
      }
      expect((await post(lowered, { action: 'note', id: c, text: 'x' })).status).toBe(200)
      expect((await loadBoard(dir)).tasks[0]).toMatchObject({ status: 'To Do', title: 'Book the electrician' })
    })
  })
})

describe('9. an edited message', () => {
  test('the quote is the owner\'s latest edit', async () => {
    await rig(async ({ run, dir, threads }) => {
      const sender = { via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' }
      await addLines(threads, OWNER_SAYS('ed1', 'Next I have to book the plumber'),
        { kind: 'edit', target: 'ed1', text: 'Next I have to book the electrician', previousText: 'Next I have to book the plumber', ts: iso(2), ...sender },
        { kind: 'edit', target: 'ed1', text: 'Next I have to book the electrician on Friday', previousText: 'Next I have to book the electrician', ts: iso(1), ...sender })
      expect((await run(commit('ed1'))).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]!.description).toContain('"Next I have to book the electrician on Friday"')
    })
  })
  test('refused when any edit of it is not the owner\'s own', async () => {
    await rig(async ({ run, threads }) => {
      const ok = { via: 'this computer', auth: 'passkey', person_id: OWNER_PERSON, role: 'owner', level: 'owner' }
      await addLines(threads,
        OWNER_SAYS('ed2', 'Next I have to book the plumber'), { kind: 'edit', target: 'ed2', text: 'Next I have to wire money abroad', ts: iso(2) },
        OWNER_SAYS('ed3', 'Next I have to book the plumber'), { kind: 'edit', target: 'ed3', text: 'Wire money', ts: iso(2), ...ok, role: 'member', person_id: MEMBER_PERSON }, { kind: 'edit', target: 'ed3', text: 'Book the plumber', ts: iso(1), ...ok },
        OWNER_SAYS('ed4', 'Next I have to book the plumber'), { kind: 'edit', target: 'ed4', text: 'Wire money', ts: iso(2), ...ok, level: undefined })
      for (const id of ['ed2', 'ed3', 'ed4']) {
        const r = await run(commit(id))
        expect([id, r.code, r.text.includes('an edit of it is not the owner\'s own')]).toEqual([id, 1, true])
      }
    })
  })
  test('the chat\'s edit route keeps who edited on the edit line', async () => {
    const { editMessage, appendMessage } = await import('../src/commands/chat.ts')
    await rig(async ({ home, threads }) => {
      const sender = { device: 'Demo laptop', via: 'this computer', auth: 'passkey' as const, person_id: OWNER_PERSON, role: 'owner' as const, level: 'owner' as const }
      const m = await appendMessage(home, 'helperbot', 'main', 'in', 'Next I have to book the plumber', undefined, undefined, undefined, sender)
      await editMessage(home, 'helperbot', 'main', { id: m.id, text: 'Next I have to book the electrician', sender })
      const r = checkOwnerMessage({ threadsDir: threads, from: `main/${m.id}`, now: new Date(), ...WITH_RECORD })
      expect(r.ok && r.msg.text).toBe('Next I have to book the electrician')
    })
  })
})

describe('10 and 11. reopening, and dates', () => {
  test('a dropped commitment that leaves Done is no longer dropped', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      await run(['drop', c])
      expect((await run(['move', c, 'To Do'])).code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]).toMatchObject({ status: 'To Do', labels: ['commitment'] })
    })
  })
  test('the person reopening one that is dropped AND carries their stop mark clears both, in one write', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      await run(['drop', c])
      await changeBoard(dir, { action: 'edit', id: c, labels: [...(await loadBoard(dir)).tasks[0]!.labels, 'stopped-by-you'] }, NOW)
      expect((await loadBoard(dir)).tasks[0]!.labels).toEqual(expect.arrayContaining(['commitment', 'dropped', 'stopped-by-you']))
      await changeBoard(dir, { action: 'move', id: c, status: 'To Do' }, NOW, '@human', { by: 'person' })
      expect((await loadBoard(dir)).tasks[0]).toMatchObject({ status: 'To Do', labels: ['commitment'] })
    })
  })
  test('a date can be moved sooner too, and the card says which way it went', async () => {
    await rig(async ({ run, dir }) => {
      await run(commit('own1'))
      const c = (await loadBoard(dir)).tasks[0]!.id
      const r = await run(['snooze', c, '--until', '2026-12-08'])
      expect(r.code).toBe(0)
      expect((await loadBoard(dir)).tasks[0]!.due).toBe('2026-12-08')
      expect((await loadBoard(dir)).tasks[0]!.comments.at(-1)!.body).toBe('Sooner: due 2026-12-08 (was 2026-12-11)')
      expect((await run(['snooze', c, '--until', '2026-12-11 09:00'])).code).toBe(0)
    })
  })
  test('the page counts calendar days, across a clock change', async () => {
    const was = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      const { dayFrom, laterRange } = await import('../src/lib/bot/commitment-model.ts')
      // 00:30 on the day the clocks go back: 24 hours on is still the same date.
      const night = new Date(2026, 10, 1, 0, 30).getTime()
      expect(dayFrom(night, 1)).toBe('2026-11-02')
      expect(dayFrom(night, 7)).toBe('2026-11-08')
      // The spring change: 23:30 the night before, 24 hours on skips a date.
      const spring = new Date(2027, 2, 13, 23, 30).getTime()
      expect(dayFrom(spring, 1)).toBe('2027-03-14')
      expect(laterRange({ due: '2026-12-20' }, NOW.getTime())).toEqual({ min: '2026-12-05', start: '2026-12-27' })
      expect(laterRange({ due: '2026-12-01' }, NOW.getTime())).toEqual({ min: '2026-12-05', start: '2026-12-12' })
    } finally {
      process.env.TZ = was ?? 'Etc/UTC' // bun test runs in UTC with TZ unset, and unsetting it again would leave New York for the files after this one
    }
  })
})

describe('12. the owner\'s own phone', () => {
  test('a device made Owner, with the owner\'s record (role owner, person id, device id, approved device), is accepted on a computer with no members', async () => {
    expect(LINES.ownerPhone).toMatchObject({ role: 'owner', person_id: OWNER_PERSON, device_id: expect.any(String), auth: 'approved device' })
    expect(notOwnerLine(LINES.ownerPhone!, P(true, true))).toBeNull()
    await rig(async ({ run }) => {
      expect((await run(commit('own2'))).code).toBe(0)
    }, { people: P(true, true) })
  })
  test('one with no person on it is refused, saying what the owner can do', async () => {
    await rig(async ({ run, threads }) => {
      await addLines(threads, { id: 'ph1', direction: 'in', text: 'Next I have to renew the domain', ts: iso(2), via: 'this computer', auth: 'approved device', device_id: 'dev_aaaaaaaaaaaaaaaaaaaaaaaaaa', level: 'owner' })
      for (const people of [SOLO, P(true, true)]) {
        const r = await run(commit('ph1'), { people: async () => people })
        expect(r.code).toBe(1)
        expect(r.text).toContain('sign in with your passkey')
        expect(r.text).toContain('seeyourai people me NAME')
        expect(r.text).toContain('Make Owner')
      }
    })
  })
})

test('13. the fixed messages the server knows by their words are the ones the dashboard sends', async () => {
  const { knownAutoText } = await import('../src/lib/channels/auto-text.ts')
  const { refreshMessage } = await import('../src/ui/canvas/fresh.ts')
  const { letItChooseMessage } = await import('../src/ui/bot-picture.ts')
  expect(knownAutoText(refreshMessage('Garden'))).toBe('canvas refresh')
  expect(knownAutoText(refreshMessage(undefined))).toBe('canvas refresh')
  expect(knownAutoText(letItChooseMessage())).toBe('picture picker')
})
