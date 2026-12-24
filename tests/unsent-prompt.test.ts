// A prompt seeyourai typed whose Enter the session swallowed: Enter is pressed again at a later tick, only while the box holds exactly
// that text, and what waited behind it goes on. A made-up session first, then both paths against a stand-in `tmux` on PATH.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tickOne } from '../src/commands/tick.ts'
import { runSchedule, runWaitingSchedules, sendUnsent } from '../src/schedules/run.ts'
import { lastFiredAt } from '../src/schedules/glance.ts'
import { lookAt } from '../src/screen/look.ts'
import { noteRunning } from '../src/screen/session-notes.ts'
import { openTurn } from '../src/screen/turn.ts'
import { sendAgain, typeRemembered, UNSENT_ALERT_MS } from '../src/screen/unsent.ts'
import { idleClear } from '../src/session/idle-clear.ts'
import { mkdtempSync } from './tmp'

const RULE = '─'.repeat(60)
const FOOT = '  ⏵⏵ auto mode on (shift+tab to cycle)'
const QUESTION = ' Which colour?\n ❯ 1. Red\n   2. Blue\n\n Enter to select · Esc to cancel'
const ONE = '[scheduled-tick] Time to run the "garden" schedule. Water the plants and write down which of them need new soil.'
const LONG = `${ONE}\n${Array.from({ length: 20 }, (_, i) => `Step ${i}: look at bed ${i}.`).join('\n')}`

const rowsOf = (text: string) => text.split('\n').flatMap(l => l.match(/.{1,56}(?:\s|$)/g) ?? ['']).map(r => r.trimEnd())
const screenOf = (rows: string[], top = RULE, above = '⏺ Done.') => [above, '', top, ...rows.map((r, i) => (i || top !== RULE ? '  ' : '❯ ') + r), RULE, FOOT].join('\n')

/** Claude Code as far as this goes: a box that takes a paste, and an Enter that does nothing while `deaf`. */
function session(o: { as?: (text: string) => string } = {}) {
  const s = {
    dir: mkdtempSync('/tmp/unsent-'), held: '', deaf: true, enters: 0, got: [] as string[], took: [] as string[],
    /** Something else than the box and what it holds. */
    shows: null as string | null,
    screen: () => s.shows ?? screenOf(rowsOf(s.held && o.as ? o.as(s.held) : s.held)),
    enter: async () => { s.enters++; if (!s.deaf && s.held) { s.got.push(s.held); s.held = '' } },
    type: (text: string) => typeRemembered(s.dir, text, { what: 'schedule garden', schedule: 'garden' }, {
      box: async () => lookAt(s.screen()).box, paste: async () => { s.held += text }, enter: s.enter, sleep: async () => {},
    }),
    again: (later = 60_000) => sendAgain(s.dir, {
      screen: async () => s.screen(), enter: s.enter, taken: t => s.took.includes(t), now: () => Date.now() + later, sleep: async () => {},
    }),
    remembered: () => existsSync(join(s.dir, 'unsent.json')),
  }
  return s
}
async function stuck(text = ONE, o: Parameters<typeof session>[0] = {}) {
  const s = session(o)
  expect(await s.type(text)).toBe('stuck')
  expect(s.remembered()).toBe(true)
  s.enters = 0
  return s
}

describe('Enter again on our own text', () => {
  test('a screen caught half drawn does not give it up; the next look does what is right', async () => {
    const s = await stuck()
    s.deaf = false
    const whole = s.screen
    let looks = 0
    s.screen = () => (looks++ ? whole() : screenOf([ONE.slice(0, 20)]))
    expect(await s.again()).toMatchObject({ result: 'sent' })
    expect(s.got).toEqual([ONE])
  })

  test('words of a question in the agent\'s last answer do not stop it: the box is there', async () => {
    const s = await stuck()
    s.deaf = false
    s.screen = () => screenOf(rowsOf(s.held), RULE, '⏺ Do you want to make this change? Would you like to proceed?')
    expect(await s.again()).toMatchObject({ result: 'sent' })
    expect(s.got).toEqual([ONE])
  })

  test('a question that opens after a swallowed Enter: it waits, and is sent when the question is gone', async () => {
    const s = await stuck()
    const enter = s.enter
    let asks = true
    const p = () => sendAgain(s.dir, {
      screen: async () => s.screen(), enter: async () => { await enter(); if (asks) s.shows = QUESTION }, taken: t => s.took.includes(t), sleep: async () => {},
    })
    expect(await p()).toMatchObject({ result: 'waits' })
    expect([s.remembered(), s.enters]).toEqual([true, 1])
    asks = false
    s.shows = null
    s.deaf = false
    expect(await p()).toMatchObject({ result: 'sent' })
    expect(s.got).toEqual([ONE])
  })

  test('our paste marker that was never seen, for a question came first: no Enter, it is kept, and the owner hears of it once', async () => {
    const s = session({ as: () => '[Pasted text #1 +20 lines]' })
    const screen = s.screen
    // The question opens with the paste.
    s.screen = () => (s.held ? QUESTION : screen())
    expect(await s.type(LONG)).toBe('stuck')
    s.screen = screen
    s.enters = 0
    expect(await s.again()).toMatchObject({ result: 'stuck' })
    expect(await s.again(UNSENT_ALERT_MS)).toMatchObject({ result: 'stuck', tell: true })
    expect((await s.again(UNSENT_ALERT_MS))?.tell).toBeUndefined()
    expect([s.enters, s.remembered()]).toEqual([0, true])
  })

  test('what was submitted is not remembered', async () => {
    const s = session()
    s.deaf = false
    expect(await s.type(ONE)).toBe('sent')
    expect(s.remembered()).toBe(false)
    expect(await s.again()).toBeNull()
  })

  test('swallowed for a while, then submitted once', async () => {
    const s = await stuck()
    expect(await s.again()).toEqual({ what: 'schedule garden', schedule: 'garden', result: 'stuck' })
    s.deaf = false
    expect(await s.again()).toMatchObject({ result: 'sent' })
    expect(s.got).toEqual([ONE])
    expect(await s.again()).toBeNull()
  })

  test('as a paste marker: the same one is ours, another one with as many lines is not', async () => {
    let marker = '[Pasted text #1 +20 lines]'
    const s = await stuck(LONG, { as: () => marker })
    marker = '[Pasted text #2 +20 lines]'
    expect(await s.again()).toMatchObject({ result: 'changed' })
    expect(s.enters).toBe(0)
    marker = '[Pasted text #1 +20 lines]'
    const t = await stuck(LONG, { as: () => marker })
    t.deaf = false
    expect(await t.again()).toMatchObject({ result: 'sent' })
    expect(t.got).toEqual([LONG])
  })

  test('one character of a person, anywhere, and it is theirs: no Enter, now or later', async () => {
    const edits = [`${ONE}x`, `${ONE} é`, ONE.slice(0, -1), ONE.replace('Water', 'water'), ONE.replace('garden', 'gar den'), `x${ONE}`, `${ONE}\n[Pasted text #1 +3 lines]`]
    for (const edit of edits) {
      const s = await stuck()
      s.deaf = false
      s.held = edit
      expect([edit, (await s.again())?.result]).toEqual([edit, 'changed'])
      s.held = ONE
      expect(await s.again()).toBeNull()
      expect(s.enters).toBe(0)
    }
  })

  test('an emoji taken out is an edit too', async () => {
    const s = await stuck(`${ONE} 🌱 Thanks.`)
    s.held = `${ONE} Thanks.`
    expect(await s.again()).toMatchObject({ result: 'changed' })
    expect(s.enters).toBe(0)
  })

  test('a screen made narrower since changes nothing', async () => {
    const s = await stuck()
    s.shows = screenOf(ONE.match(/.{1,30}(?:\s|$)/g)!.map(r => r.trimEnd()))
    const press = s.enter
    s.deaf = false
    s.enter = async () => { await press(); s.shows = null }
    expect(await s.again()).toMatchObject({ result: 'sent' })
  })

  test('an edit between two Enters stops the second', async () => {
    const s = await stuck()
    const press = s.enter
    s.enter = async () => { await press(); s.held += '!' }
    expect(await s.again()).toMatchObject({ result: 'changed' })
    expect(s.enters).toBe(1)
  })

  test('a tall one shows only its end: ours as long as that is the end of it', async () => {
    const tall = (text: string, n: number) => screenOf(rowsOf(text).slice(-n), `── ↑ 5 more ${RULE}`)
    const s = await stuck(LONG, { as: t => t })
    s.shows = tall(LONG, 6)
    s.deaf = false
    const press = s.enter
    s.enter = async () => { await press(); s.shows = null }
    expect(await s.again()).toMatchObject({ result: 'sent' })
    expect(s.got).toEqual([LONG])
    const cursorUp = screenOf(rowsOf(LONG).slice(0, 6)).replace(new RegExp(`${RULE}\n${FOOT}`), `── ↓ 9 more ${RULE}\n${FOOT}`)
    for (const other of [tall(`${LONG}x`, 6), tall(LONG.slice(0, -4), 6), tall(LONG, 1), cursorUp]) {
      const p = await stuck(LONG)
      p.shows = other
      expect(await p.again()).toMatchObject({ result: 'changed' })
      expect(p.enters).toBe(0)
    }
  })

  test('typed into a box that scrolls: submitted at the first go', async () => {
    const s = session()
    s.deaf = false
    s.screen = () => (s.held ? screenOf(rowsOf(s.held).slice(-6), `── ↑ 5 more ${RULE}`) : screenOf(['']))
    expect(await s.type(LONG)).toBe('sent')
    expect(s.got).toEqual([LONG])
  })

  test('a question, a turn or no screen: it waits, and goes when that is over', async () => {
    const s = await stuck()
    s.deaf = false
    for (const shows of [QUESTION, screenOf(rowsOf(ONE), RULE, '✻ Baking… (12s · esc to interrupt)')]) {
      s.shows = shows
      expect(await s.again(UNSENT_ALERT_MS)).toEqual({ what: 'schedule garden', schedule: 'garden', result: 'waits' })
    }
    s.shows = null
    openTurn(s.dir, {})
    expect(await s.again()).toMatchObject({ result: 'waits' })
    expect(s.enters).toBe(0)
    rmSync(join(s.dir, 'turn.json'))
    expect(await s.again()).toMatchObject({ result: 'sent' })
  })

  test('an empty box: the transcript says whether a slow Enter worked after all', async () => {
    for (const [took, result] of [[[ONE], 'sent'], [[], 'left']] as const) {
      const s = await stuck()
      s.held = ''
      s.took.push(...took)
      expect(await s.again()).toMatchObject({ result })
      expect(s.enters).toBe(0)
      expect(s.remembered()).toBe(false)
    }
  })

  test('restarted since: no Enter, whatever the box shows', async () => {
    const home = mkdtempSync('/tmp/unsent-home-')
    const s = await stuck()
    const dir = join(home, 'providers', 'helperbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'unsent.json'), readFileSync(join(s.dir, 'unsent.json')))
    noteRunning({ seeyouraiHome: home, botName: 'helperbot' } as Parameters<typeof noteRunning>[0])
    s.dir = dir
    expect(await s.again()).toMatchObject({ result: 'restarted' })
    expect(s.enters).toBe(0)
    expect(s.remembered()).toBe(false)
  })

  test('ten minutes: the owner is told once, and it is still tried', async () => {
    const s = await stuck()
    expect((await s.again(UNSENT_ALERT_MS - 5000))!.tell).toBeUndefined()
    expect((await s.again(UNSENT_ALERT_MS))!.tell).toBe(true)
    expect(await s.again(2 * UNSENT_ALERT_MS)).toEqual({ what: 'schedule garden', schedule: 'garden', result: 'stuck' })
    s.deaf = false
    expect(await s.again(3 * UNSENT_ALERT_MS)).toMatchObject({ result: 'sent' })
  })
})

// ---- Both paths, end to end.

let bin = ''
const savedPath = process.env.PATH
const f = (name: string) => join(bin, name)
const got = () => (existsSync(f('got')) ? readFileSync(f('got'), 'utf8').split('<<sent>>').map(t => t.trim()).filter(Boolean) : [])

beforeAll(() => {
  bin = mkdtempSync('/tmp/unsent-bin-')
  writeFileSync(f('tmux'), `#!/bin/sh
cd "${bin}"
case "$1" in
  list-sessions) echo '1 helperbot' ;;
  display-message) echo 0 ;;
  capture-pane)
    printf '⏺ Done.\\n\\n${RULE}\\n'
    if [ ! -f box ]; then echo '❯ '
    elif [ "$(wc -l < box)" -gt 1 ]; then echo "❯ [Pasted text #1 +$(wc -l < box | tr -d ' ') lines]"
    else fold -s -w 56 box | sed -e '1s/^/❯ /' -e '2,$s/^/  /'; echo; fi
    printf '${RULE}\\n${FOOT}\\n' ;;
  load-buffer) cat > "$3" ;;
  paste-buffer) cat "$5" >> box ;;
  send-keys)
    if [ "$4" = -l ]; then printf %s "$5" >> box
    elif [ -f box ] && [ ! -f deaf ]; then cat box >> got; echo '<<sent>>' >> got; rm box; fi ;;
esac
exit 0
`)
  chmodSync(f('tmux'), 0o755)
  process.env.PATH = `${bin}:${savedPath}`
})
afterAll(() => {
  process.env.PATH = savedPath
})
beforeEach(() => {
  for (const n of ['box', 'got', 'deaf']) rmSync(f(n), { force: true })
})

function agent() {
  const home = mkdtempSync('/tmp/unsent-e2e-')
  const botDir = join(home, 'helperbot')
  const schedulesDir = join(botDir, 'schedules')
  for (const d of [join(botDir, '.watchdog'), join(botDir, 'memory'), schedulesDir]) mkdirSync(d, { recursive: true })
  for (const n of ['garden', 'reading']) writeFileSync(join(schedulesDir, `${n}.md`), `---\ncron: "0 9 * * *"\n---\nThe ${n} job.\n`)
  return {
    botName: 'helperbot', botDir, stateDir: join(botDir, '.watchdog'), schedulesDir, memoryDir: join(botDir, 'memory'), seeyouraiHome: home, tmuxSession: 'helperbot', branch: 'main',
    raw: { IDLE_CLEAR_MINUTES: '30' }, childEnv: {}, botCmd: 'claude',
  } as never as Parameters<typeof runSchedule>[0]
}

test('a schedule: submitted at a later tick and counted, then the one that waited behind it runs', async () => {
  const ctx = agent()
  const logs: string[] = []
  const log = async (m: string) => { logs.push(m) }
  writeFileSync(f('deaf'), '')
  await runSchedule(ctx, 'garden', log)
  await runSchedule(ctx, 'reading', log)
  const waiting = join(ctx.seeyouraiHome, 'providers', 'helperbot', 'waiting')
  expect(readdirSync(waiting)).toEqual(['reading'])
  expect(lastFiredAt(ctx.seeyouraiHome, 'helperbot', 'garden')).toBeNull()
  expect(logs.join('\n')).not.toContain('The garden job')

  rmSync(f('deaf'))
  expect(await sendUnsent(ctx, log)).toBe(true)
  expect(got()).toEqual([expect.stringContaining('The garden job.')])
  expect(lastFiredAt(ctx.seeyouraiHome, 'helperbot', 'garden')).not.toBeNull()
  await runWaitingSchedules(ctx, log)
  expect(got()).toHaveLength(2)
  expect(got()[1]).toContain('The reading job.')
  expect(readdirSync(waiting)).toEqual([])
  expect(await sendUnsent(ctx, log)).toBe(false)
}, 30_000)

test('the prompt to save notes: submitted at a later tick; no schedule is counted, and a person\'s edit is told as one', async () => {
  const ctx = agent()
  const logs: string[] = []
  const log = async (m: string) => { logs.push(m) }
  const marker = join(ctx.stateDir, 'last-active')
  writeFileSync(marker, 'x')
  const hourAgo = (Date.now() - 3_600_000) / 1000
  utimesSync(marker, hourAgo, hourAgo)
  writeFileSync(f('deaf'), '')
  expect(await idleClear(ctx, log)).toEqual({ clear: false, reason: 'saving' })
  expect(logs.at(-1)).toContain('not submitted')
  expect(await idleClear(ctx, log)).toEqual({ clear: false, reason: 'draft' })
  const record = readFileSync(join(ctx.seeyouraiHome, 'providers', 'helperbot', 'unsent.json'))

  // The whole tick: it is sent, and no /clear follows before its turn shows.
  rmSync(f('deaf'))
  await tickOne(ctx, { log, autosync: async () => {}, run: async () => true, alert: async () => true })
  expect(got()).toHaveLength(1)
  expect(got()[0]).toStartWith('The idle check will clear this chat soon.')

  writeFileSync(join(ctx.seeyouraiHome, 'providers', 'helperbot', 'unsent.json'), record)
  writeFileSync(f('box'), `${got()[0]} ok`)
  expect(await sendUnsent(ctx, log)).toBe(false)
  expect(got()).toHaveLength(1)
  expect(logs.at(-1)).toContain('was changed, so it is left alone')
}, 30_000)

test('still stuck after ten minutes: one alert, which names the agent and the one Enter', async () => {
  const ctx = agent()
  const told: string[] = []
  const alert = async (m: string) => { told.push(m) }
  const dir = join(ctx.seeyouraiHome, 'providers', 'helperbot')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'unsent.json'), JSON.stringify({ what: 'schedule garden', schedule: 'garden', text: ONE, at: Date.now() - UNSENT_ALERT_MS }))
  writeFileSync(f('box'), ONE)
  writeFileSync(f('deaf'), '')
  await sendUnsent(ctx, async () => {}, alert)
  await sendUnsent(ctx, async () => {}, alert)
  expect(told).toHaveLength(1)
  expect(told[0]).toContain('helperbot: schedule garden')
  expect(told[0]).toContain('press Enter once')
  expect(told[0]).not.toContain('Water the plants')
}, 60_000)
