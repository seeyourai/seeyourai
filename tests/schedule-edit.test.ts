// Changing a schedule file from the dashboard (lib/bot/schedule-edit.ts), the simple time choices
// (lib/bot/schedule-when.ts) and that a paused schedule is not fired by the tick. Folders are
// temp dirs; the clock is passed in; nothing sleeps.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tickOne } from '../src/commands/tick.ts'
import { createSchedule, newFile, readSource, ScheduleError, setKey, setPaused, setPrompt, slugOf, trashSchedule, updateSchedule } from '../src/lib/bot/schedule-edit.ts'
import { isPaused, parseCronFrontmatter, scheduleBody } from '../src/lib/bot/schedule-file.ts'
import { cronProblem, cronToWhen, cronWords, MINUTE_STEPS, whenProblem, whenToCron, whenWords, type When } from '../src/lib/bot/schedule-when.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let base = ''
let bot = ''
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'syai-schededit-'))
  bot = join(base, 'helperbot')
  mkdirSync(join(bot, 'schedules'), { recursive: true })
})
afterEach(() => rmSync(base, { recursive: true, force: true }))
const file = (n: string) => join(bot, 'schedules', `${n}.md`)
const write = (n: string, t: string) => writeFileSync(file(n), t)
const read = (n: string) => readFileSync(file(n), 'utf8')
const refused = async (p: Promise<unknown>) => (await p.then(() => null, e => e)) as ScheduleError | null
const NOW = new Date(2026, 11, 7, 10, 15, 30)

describe('the text of a file', () => {
  const FILE = '---\ncron: "0 7 * * *"\nack: required\nowner: someone  \n---\n# Brief\n\nLine one.\n\n  indented  \n'

  test('pausing adds one line and takes it out again; every other byte is the same', () => {
    const paused = setKey(FILE, 'enabled', 'false')
    expect(paused).toBe('---\ncron: "0 7 * * *"\nack: required\nowner: someone  \nenabled: false\n---\n# Brief\n\nLine one.\n\n  indented  \n')
    expect(isPaused(paused)).toBe(true)
    expect(setKey(paused, 'enabled', null)).toBe(FILE)
  })
  test('a new time replaces only the cron line, keeping unknown keys and the prompt', () => {
    const out = setKey(FILE, 'cron', '"30 8 * * 1-5"')
    expect(out).toBe(FILE.replace('"0 7 * * *"', '"30 8 * * 1-5"'))
    expect(parseCronFrontmatter(out)).toBe('30 8 * * 1-5')
  })
  test('a new prompt replaces the body and leaves the frontmatter byte for byte', () => {
    const out = setPrompt(FILE, 'Do the other thing.\nThen stop.')
    expect(out).toBe('---\ncron: "0 7 * * *"\nack: required\nowner: someone  \n---\nDo the other thing.\nThen stop.\n')
    expect(scheduleBody(out)).toBe('Do the other thing.\nThen stop.')
  })
  test('CRLF files stay CRLF; a file with no frontmatter gets one for a key, and none for a prompt', () => {
    const crlf = '---\r\ncron: "0 7 * * *"\r\n---\r\nHi\r\n'
    expect(setKey(crlf, 'enabled', 'false')).toBe('---\r\ncron: "0 7 * * *"\r\nenabled: false\r\n---\r\nHi\r\n')
    expect(setPrompt(crlf, 'a\nb')).toBe('---\r\ncron: "0 7 * * *"\r\n---\r\na\r\nb\r\n')
    expect(setKey('Just words\n', 'enabled', 'false')).toBe('---\nenabled: false\n---\nJust words\n')
    expect(setKey('Just words\n', 'enabled', null)).toBe('Just words\n')
    expect(setPrompt('Just words\n', 'New')).toBe('New\n')
  })
  test('only `enabled: false` pauses; absent, true, or a lookalike in the body does not', () => {
    expect(isPaused(FILE)).toBe(false)
    expect(isPaused('---\ncron: "* * * * *"\nenabled: true\n---\nx')).toBe(false)
    expect(isPaused('---\ncron: "* * * * *"\nenabled: "False"\n---\nx')).toBe(true)
    expect(isPaused('---\ncron: "* * * * *"\n---\nenabled: false\n')).toBe(false)
  })
  test('a new file is the cron and the prompt', () => {
    expect(newFile('0 9 * * *', '  Hello\n\n')).toBe('---\ncron: "0 9 * * *"\n---\n  Hello\n')
  })
})

describe('file names come from the title', () => {
  test('lowercase, dashes, no dots or separators, a length cap, never empty', () => {
    expect(slugOf('Morning brief')).toBe('morning-brief')
    expect(slugOf('  Café — Ünïcode!  ')).toBe('cafe-unicode')
    expect(slugOf('../../etc/passwd')).toBe('etc-passwd')
    expect(slugOf('a/b\\c.md')).toBe('a-b-c-md')
    expect(slugOf('...')).toBe('schedule')
    expect(slugOf('x'.repeat(200))).toHaveLength(48)
    expect(slugOf('a'.repeat(47) + ' b')).toBe('a'.repeat(47))
  })
  test('a title with a path in it makes a file in schedules/, and nowhere else', async () => {
    const { name } = await createSchedule(bot, { title: '../../escape', cron: '0 9 * * *', prompt: 'x' })
    expect(name).toBe('escape')
    expect(readdirSync(join(bot, 'schedules'))).toEqual(['escape.md'])
    expect(existsSync(join(base, 'escape.md'))).toBe(false)
  })
})

describe('the folder', () => {
  test('create writes the file, and never overwrites one that is there', async () => {
    const { name } = await createSchedule(bot, { title: 'Morning brief', cron: '0 7 * * *', prompt: 'Summarise the news.' })
    expect(read(name)).toBe('---\ncron: "0 7 * * *"\n---\nSummarise the news.\n')
    write('keep', '---\ncron: "0 1 * * *"\n---\nMine\n')
    const e = await refused(createSchedule(bot, { title: 'Keep', cron: '0 9 * * *', prompt: 'x' }))
    expect(e).toMatchObject({ status: 409 })
    expect(read('keep')).toBe('---\ncron: "0 1 * * *"\n---\nMine\n')
    // no temp files left behind
    expect(readdirSync(join(bot, 'schedules')).sort()).toEqual(['keep.md', 'morning-brief.md'])
  })
  test('create makes the schedules folder of a bot that has none', async () => {
    const fresh = join(base, 'newbot')
    mkdirSync(fresh)
    await createSchedule(fresh, { title: 'First', cron: '*/5 * * * *', prompt: 'Hi' })
    expect(readdirSync(join(fresh, 'schedules'))).toEqual(['first.md'])
  })
  test('a missing title or prompt, or one over the limit, is refused and writes nothing', async () => {
    expect(await refused(createSchedule(bot, { title: '  ', cron: '0 9 * * *', prompt: 'x' }))).toMatchObject({ status: 400 })
    expect(await refused(createSchedule(bot, { title: 'T', cron: '0 9 * * *', prompt: '  ' }))).toMatchObject({ status: 400 })
    expect(await refused(createSchedule(bot, { title: 'T', cron: '0 9 * * *', prompt: 'x'.repeat(15_001) }))).toMatchObject({ status: 413 })
    expect(await refused(createSchedule(bot, { title: 'T'.repeat(81), cron: '0 9 * * *', prompt: 'x' }))).toMatchObject({ status: 400 })
    expect(readdirSync(join(bot, 'schedules'))).toEqual([])
    await createSchedule(bot, { title: 'Just fits', cron: '0 9 * * *', prompt: 'x'.repeat(15_000) })
  })
  test('update keeps unknown keys, the other half, and the file mode', async () => {
    write('brief', '---\ncron: "0 7 * * *"\nack: required\nx-note: keep me\n---\nOld prompt.\n')
    await updateSchedule(bot, 'brief', { cron: '15 6 * * 1-5' })
    expect(read('brief')).toBe('---\ncron: "15 6 * * 1-5"\nack: required\nx-note: keep me\n---\nOld prompt.\n')
    await updateSchedule(bot, 'brief', { prompt: 'New prompt.' })
    expect(read('brief')).toBe('---\ncron: "15 6 * * 1-5"\nack: required\nx-note: keep me\n---\nNew prompt.\n')
    expect(readdirSync(join(bot, 'schedules'))).toEqual(['brief.md'])
  })
  test('pause and resume only touch the enabled line', async () => {
    const text = '---\ncron: "0 7 * * *"\nack: required\n---\nBody\n\n'
    write('brief', text)
    await setPaused(bot, 'brief', true)
    expect(isPaused(read('brief'))).toBe(true)
    expect(scheduleBody(read('brief'))).toBe('Body')
    await setPaused(bot, 'brief', false)
    expect(read('brief')).toBe(text)
  })
  test('a name is one of the files in the folder: paths, dots, links and unknown names are refused', async () => {
    write('real', '---\ncron: "0 7 * * *"\n---\nx\n')
    writeFileSync(join(base, 'secret.md'), 'outside\n')
    symlinkSync(join(base, 'secret.md'), file('linked'))
    for (const bad of ['../secret', '..', '.', 'a/b', '/etc/passwd', '', '.hidden', 'real/../real']) {
      expect(await refused(setPaused(bot, bad, true))).toBeInstanceOf(ScheduleError)
      expect(await refused(trashSchedule(bot, bad, NOW))).toBeInstanceOf(ScheduleError)
      expect(await refused(updateSchedule(bot, bad, { prompt: 'x' }))).toBeInstanceOf(ScheduleError)
    }
    expect(await refused(setPaused(bot, 'missing', true))).toMatchObject({ status: 404 })
    expect(await refused(updateSchedule(bot, 'linked', { prompt: 'x' }))).toMatchObject({ status: 400 })
    expect(readFileSync(join(base, 'secret.md'), 'utf8')).toBe('outside\n')
    expect(lstatSync(file('linked')).isSymbolicLink()).toBe(true)
  })
  test('delete moves the file to schedules/.trash, with the time in its name, and never over another', async () => {
    write('brief', '---\ncron: "0 7 * * *"\n---\nBody\n')
    const a = await trashSchedule(bot, 'brief', NOW)
    expect(a.kept).toBe('schedules/.trash/brief-20261207-101530.md')
    expect(existsSync(file('brief'))).toBe(false)
    expect(readFileSync(join(bot, a.kept), 'utf8')).toBe('---\ncron: "0 7 * * *"\n---\nBody\n')
    write('brief', 'again\n')
    const b = await trashSchedule(bot, 'brief', NOW)
    expect(b.kept).toBe('schedules/.trash/brief-20261207-101530-1.md')
    expect(readdirSync(join(bot, 'schedules', '.trash')).sort()).toEqual(['brief-20261207-101530-1.md', 'brief-20261207-101530.md'])
    expect(readFileSync(join(bot, a.kept), 'utf8')).toContain('Body')
  })
  test('the source is the file as written, not masked', async () => {
    // Shaped like a credential, built in pieces so no scanner takes this file for one.
    const text = `---\ncron: "0 7 * * *"\n---\nUse ${['ghp', '0123456789abcdefghij0123'].join('_')}\n`
    write('brief', text)
    expect(await readSource(bot, 'brief')).toEqual({ text, size: text.length })
  })
})

describe('the tick', () => {
  test('a paused schedule is not fired, a running one is; resuming brings it back', async () => {
    const ctx = makeTestCtx('syai-pausetest', { seeyouraiHome: base, botDir: bot, schedulesDir: join(bot, 'schedules'), stateDir: join(bot, '.watchdog'), logFile: join(bot, '.watchdog', 'h.log'), botEnvPath: join(base, 'bots', 'x.env') })
    write('on', '---\ncron: "* * * * *"\n---\nGo.\n')
    write('off', '---\ncron: "* * * * *"\nenabled: false\n---\nGo.\n')
    const logs: string[] = []
    const deps = { autosync: async () => {}, log: async (m: string) => void logs.push(m) }
    await tickOne(ctx, deps, NOW)
    expect(logs.filter(l => l.startsWith('firing:')).map(l => l.replace(/ for \S+$/, ''))).toEqual(['firing: on (* * * * *)'])
    await setPaused(bot, 'off', false)
    logs.length = 0
    await tickOne(ctx, deps, NOW)
    expect(logs.filter(l => l.startsWith('firing:')).map(l => l.replace(/ for \S+$/, '')).sort()).toEqual(['firing: off (* * * * *)', 'firing: on (* * * * *)'])
  })
})

describe('the simple choices and the cron line', () => {
  const CASES: [When, string, string][] = [
    [{ kind: 'minutes', every: 1 }, '* * * * *', 'Every minute'],
    [{ kind: 'minutes', every: 15 }, '*/15 * * * *', 'Every 15 minutes'],
    [{ kind: 'hourly', minute: 0 }, '0 * * * *', 'Every hour, on the hour'],
    [{ kind: 'hourly', minute: 5 }, '5 * * * *', 'Every hour at :05'],
    [{ kind: 'daily', hour: 7, minute: 30 }, '30 7 * * *', 'Every day at 07:30'],
    [{ kind: 'weekdays', hour: 7, minute: 30 }, '30 7 * * 1-5', 'Every weekday at 07:30'],
    [{ kind: 'weekly', days: [0], hour: 18, minute: 0 }, '0 18 * * 0', 'Every Sunday at 18:00'],
    [{ kind: 'weekly', days: [1, 3, 5], hour: 9, minute: 5 }, '5 9 * * 1,3,5', 'Every Monday, Wednesday and Friday at 09:05'],
    [{ kind: 'weekly', days: [6, 0], hour: 10, minute: 0 }, '0 10 * * 0,6', 'Every Sunday and Saturday at 10:00'],
  ]
  test.each(CASES)('%j is "%s" and back', (w, cron, words) => {
    expect(whenToCron(w)).toBe(cron)
    expect(cronToWhen(cron)).toEqual(w.kind === 'weekly' ? { ...w, days: [...w.days].sort((a, b) => a - b) } : w)
    expect(whenWords(w)).toBe(words)
    expect(cronWords(cron)).toBe(words)
    expect(cronProblem(cron, NOW)).toBeNull()
  })
  test('every minute step round-trips; weekly with every day is daily, and Mon-Fri is weekdays', () => {
    for (const every of MINUTE_STEPS) expect(cronToWhen(whenToCron({ kind: 'minutes', every }))).toEqual({ kind: 'minutes', every })
    expect(whenToCron({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], hour: 8, minute: 0 })).toBe('0 8 * * *')
    expect(whenToCron({ kind: 'weekly', days: [1, 2, 3, 4, 5], hour: 8, minute: 0 })).toBe('0 8 * * 1-5')
    expect(cronToWhen('0 8 * * 7')).toEqual({ kind: 'weekly', days: [0], hour: 8, minute: 0 })
  })
  test('a line that is not a simple choice has none', () => {
    for (const c of ['*/7 * * * *', '0 9 1-5 * *', '0 9 * 6 *', '0 9-17 * * *', '0,30 9 * * *', '0 9 * * 1-3', '* 9 * * *', '0 9 * *']) expect(cronToWhen(c)).toBeNull()
  })
  test('a choice out of range is a problem, not a cron line', () => {
    expect(whenProblem({ kind: 'daily', hour: 24, minute: 0 })).not.toBeNull()
    expect(whenProblem({ kind: 'weekly', days: [], hour: 8, minute: 0 })).not.toBeNull()
    expect(whenProblem({ kind: 'minutes', every: 7 })).not.toBeNull()
    expect(() => whenToCron({ kind: 'hourly', minute: 60 })).toThrow()
  })
  test('what a typed cron line may be', () => {
    for (const ok of ['*/10 9-17 * * 1-5', '0 0 1 1 *', '0,30 * * * *', '0 7 * * 7', '15 */2 * * *']) expect(cronProblem(ok, NOW)).toBeNull()
    for (const bad of ['', 'every day', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * 32 * *', '* * * 13 *', '* * * * 8', '5-1 * * * *', '*/0 * * * *', 'a b c d e', '0 9 * * *\n0 9 * * *', '0 9 * * "1"', '0 0 31 2 *'])
      expect(cronProblem(bad, NOW)).toBeTypeOf('string')
  })
})
