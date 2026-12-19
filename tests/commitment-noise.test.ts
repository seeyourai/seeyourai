// The due check over a simulated day, once a minute, for every state that can last for hours: no card is written and
// the log says it once, not every minute. Then a day against a stand-in `tmux` on PATH, with the real input-box check
// (atBox) and the real typing (injectText): one agent that cannot be typed to never holds up another. Temp homes,
// invented names, no real tmux.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import type { AlertClock } from '../src/lib/claude/auth-health.ts'
import { atBox, ledgerPath, readLedger, type CommitmentTickDeps } from '../src/commands/commitment-tick.ts'
import { providerStateDir } from '../src/lib/bot/provider.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'
import { at, rig, type Rig } from './helpers/commitment-rig.ts'

const DAY = '2026-12-11'
const START = at(`${DAY}T00:00:00Z`).getTime()
const ALWAYS_QUIET: AlertClock = { timeZone: 'Etc/UTC', quietStartMin: 0, quietEndMin: 24 * 60 }

/** Ticks from `from` (ms), once every `every` minutes, for `hours`: what was typed, and how many log lines each hour had. */
async function day(r: Rig, o: Partial<CommitmentTickDeps>, from = START, every = 1, hours = 24) {
  const typed: string[] = []
  const perHour = new Array(hours).fill(0) as number[]
  for (let m = 0; m < hours * 60; m += every) {
    const before = r.logs.length
    typed.push(...(await r.tick(new Date(from + m * 60_000), o)))
    perHour[Math.floor(m / 60)]! += r.logs.length - before
  }
  return { typed, perHour }
}

interface State {
  name: string
  /** Makes the state; may run a first tick (the ask that uses up the day, a hold said once). Returns the day's deps. */
  setup: (r: Rig) => Promise<Partial<CommitmentTickDeps>>
  /** Undoes what the file system needs undone. */
  after?: (r: Rig) => Promise<void>
}

const tasksDir = (r: Rig) => join(r.dir('helperbot'), 'backlog', 'tasks')

const STATES: State[] = [
  { name: 'asleep', setup: async () => ({ ready: async () => false }) },
  { name: 'stuck: takes nothing that is typed', setup: async () => ({ deliver: async () => 'tmux refused the paste' }) },
  { name: 'busy: on a turn, not at its box', setup: async () => ({ canType: async () => false }) },
  { name: 'in copy mode (the box check says no)', setup: async () => ({ canType: async () => false }) },
  { name: 'signed out', setup: async () => ({ cannotAnswer: async () => 'it is signed out (its login expired)' }) },
  { name: 'out of its plan', setup: async () => ({ cannotAnswer: async () => 'it is out of its plan' }) },
  { name: 'quiet hours', setup: async () => ({ clock: ALWAYS_QUIET }) },
  {
    name: 'the day\'s message already sent',
    setup: async r => {
      await r.commit('helperbot', 'own2', 'Order the seeds', '2026-12-10') // older: asked first, before the day
      expect((await r.tick(new Date(START))).length).toBe(1)
      return {}
    },
  },
  {
    name: 'held: its message is gone',
    setup: async r => {
      await writeFile(join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), '')
      await r.tick(new Date(START)) // the hold, said once on the card
      return {}
    },
  },
  {
    name: 'the held card cannot be written',
    setup: async r => {
      await writeFile(join(r.home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), '')
      await chmod(tasksDir(r), 0o500)
      return {}
    },
    after: async r => { await chmod(tasksDir(r), 0o700) },
  },
  {
    name: 'an asked card cannot be written',
    setup: async r => {
      await chmod(tasksDir(r), 0o500)
      expect((await r.tick(new Date(START))).length).toBe(1) // asked; its card cannot take the entry
      return {}
    },
    after: async r => { await chmod(tasksDir(r), 0o700) },
  },
  {
    name: 'the ledger cannot be written',
    setup: async r => {
      await mkdir(join(r.home, '.watchdog'), { recursive: true })
      await chmod(join(r.home, '.watchdog'), 0o500)
      return {}
    },
    after: async r => { await chmod(join(r.home, '.watchdog'), 0o700) },
  },
]

describe('a day in a state that lasts: no card is written, and four log lines an hour at most', () => {
  for (const s of STATES) {
    test(s.name, async () => {
      await rig(['helperbot'], async r => {
        await r.commit('helperbot', 'own1', 'Book the electrician', DAY)
        const o = await s.setup(r)
        try {
          const files = async () => Promise.all((await readdir(tasksDir(r))).map(f => readFile(join(tasksDir(r), f), 'utf8')))
          const cards = await files()
          const { typed, perHour } = await day(r, o)
          expect(typed).toEqual([])
          expect(await files()).toEqual(cards)
          expect(Math.max(...perHour)).toBeLessThanOrEqual(4)
          expect(perHour.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(s.name === 'the ledger cannot be written' ? 72 : 6)
        } finally {
          await s.after?.(r)
        }
      })
    }, 20000)
  }
})

// ---------------------------------------------------------------- the real box check and typing, against a stand-in tmux

let bin = ''
const savedPath = process.env.PATH
const savedLook = process.env.BOT_INJECT_LOOK_MS

beforeAll(() => {
  bin = mkdtempSync('/tmp/syai-due-tmux-')
  // One folder per session under $bin/s: `mode` (copy mode when 1), `draft` (the box holds someone's words),
  // `refuse` (paste-buffer fails), `pasted` (our paste sits in the box), `submitted` (each Enter on it).
  writeFileSync(join(bin, 'tmux'), `#!/bin/sh
t=""; prev=""; last=""
for a in "$@"; do [ "$prev" = "-t" ] && t="$a"; prev="$a"; last="$a"; done
t=\${t#=}; t=\${t%%:*}
D="${bin}/s/$t"
case "$1" in
  display-message) cat "$D/mode" 2>/dev/null || echo 0 ;;
  has-session) [ -d "$D" ] ;;
  capture-pane)
    if [ -f "$D/pasted" ]; then n=$(tr -cd '\\n' < "${bin}/buffer" | wc -c | tr -d ' '); sed "s/@N@/$n/" "${bin}/pasted-screen"
    elif [ -f "$D/draft" ]; then cat "${bin}/draft-screen"
    else cat "${bin}/ready-screen"; fi ;;
  load-buffer) cat > "${bin}/buffer" ;;
  paste-buffer) [ -f "$D/refuse" ] && exit 1; [ -d "$D" ] || exit 1; touch "$D/pasted" ;;
  send-keys) if [ "$last" = "Enter" ] && [ -f "$D/pasted" ]; then cat "${bin}/buffer" >> "$D/submitted"; printf '\\n--\\n' >> "$D/submitted"; rm "$D/pasted"; fi ;;
  *) exit 0 ;;
esac
`)
  chmodSync(join(bin, 'tmux'), 0o755)
  writeFileSync(join(bin, 'ready-screen'), CLAUDE_CODE_SCREENS.idle)
  writeFileSync(join(bin, 'draft-screen'), CLAUDE_CODE_SCREENS.draft)
  writeFileSync(join(bin, 'pasted-screen'), CLAUDE_CODE_SCREENS.pasted.replace('+4 lines', '+@N@ lines'))
  process.env.PATH = `${bin}:${savedPath}`
  process.env.BOT_INJECT_LOOK_MS = '1'
})
afterAll(() => {
  process.env.PATH = savedPath
  if (savedLook === undefined) delete process.env.BOT_INJECT_LOOK_MS
  else process.env.BOT_INJECT_LOOK_MS = savedLook
})

const session = (name: string) => join(bin, 's', `syai-due-${name}`)
/** Each tmux call here starts a script (tens of ms where the sandbox checks it): the stuck day ticks every 10 minutes, the skip of an agent that took nothing. */
const EVERY = 10
const submitted = (name: string) => (existsSync(join(session(name), 'submitted')) ? readFileSync(join(session(name), 'submitted'), 'utf8').split('\n--\n').filter(Boolean) : [])

describe('the input-box check (atBox), against the stand-in tmux', () => {
  test('refuses copy mode and a draft that is not exactly our own text; takes an empty box and our own unsent text', async () => {
    await rig(['helperbot'], async r => {
      rmSync(join(bin, 's'), { recursive: true, force: true })
      mkdirSync(session('helperbot'), { recursive: true })
      mkdirSync(providerStateDir(r.home, 'helperbot'), { recursive: true })
      writeFileSync(join(providerStateDir(r.home, 'helperbot'), 'typed'), '')
      await writeFile(join(r.home, 'bots', 'helperbot.env'), `${await readFile(join(r.home, 'bots', 'helperbot.env'), 'utf8')}TMUX_SESSION=syai-due-helperbot\n`)
      const ctx = await r.ctx('helperbot')
      expect(await atBox(ctx)).toBe(true)
      writeFileSync(join(session('helperbot'), 'mode'), '1\n')
      expect(await atBox(ctx)).toBe(false)
      rmSync(join(session('helperbot'), 'mode'))
      // Someone's words in the box, while an older text of ours is on record: not ours, so no.
      writeFileSync(join(session('helperbot'), 'draft'), '')
      const pending = join(providerStateDir(r.home, 'helperbot'), 'inject.json')
      writeFileSync(pending, JSON.stringify({ text: 'an older message', seen: true }))
      expect(await atBox(ctx)).toBe(false)
      // Exactly our own text, pasted and not sent: yes (typing submits it, never a second copy).
      rmSync(join(session('helperbot'), 'draft'))
      writeFileSync(join(bin, 'buffer'), 'one\ntwo\nthree\nfour\nfive')
      writeFileSync(join(session('helperbot'), 'pasted'), '')
      writeFileSync(pending, JSON.stringify({ text: 'one\ntwo\nthree\nfour\nfive', seen: true }))
      expect(await atBox(ctx)).toBe(true)
      writeFileSync(pending, JSON.stringify({ text: 'one\ntwo', seen: true }))
      expect(await atBox(ctx)).toBe(false)
    })
  })
})

describe('one agent that cannot be typed to never holds up another (real atBox and injectText, a stand-in tmux)', () => {
  const stuck: [string, (r: Rig) => Promise<void>][] = [
    // The bug as it was: an earlier text of ours on record, and someone else's words in the box. Typing would refuse
    // every minute, so the box check must refuse first.
    ['someone else\'s draft, with an old text of ours on record', async r => {
      writeFileSync(join(session('helperbot'), 'draft'), '')
      writeFileSync(join(providerStateDir(r.home, 'helperbot'), 'inject.json'), JSON.stringify({ text: 'an older message', seen: true }))
    }],
    ['someone scrolling it (copy mode)', async () => { writeFileSync(join(session('helperbot'), 'mode'), '1\n') }],
    ['tmux refuses the paste', async () => { writeFileSync(join(session('helperbot'), 'refuse'), '') }],
  ]
  for (const [name, make] of stuck) {
    test(name, async () => {
      await rig(['helperbot', 'gardenbot'], async r => {
        rmSync(join(bin, 's'), { recursive: true, force: true })
        for (const a of ['helperbot', 'gardenbot']) {
          mkdirSync(session(a), { recursive: true })
          mkdirSync(providerStateDir(r.home, a), { recursive: true })
          writeFileSync(join(providerStateDir(r.home, a), 'typed'), '') // typed with care: injectText's rules
          await writeFile(join(r.home, 'bots', `${a}.env`), `${await readFile(join(r.home, 'bots', `${a}.env`), 'utf8')}TMUX_SESSION=syai-due-${a}\n`)
        }
        const help = await r.commit('helperbot', 'own1', 'Book the electrician', '2026-12-10') // older: first in line
        const gard = await r.commit('gardenbot', 'own2', 'Order the seeds', DAY)
        await make(r)
        const helpCard = await r.cardText('helperbot', help)
        const o: Partial<CommitmentTickDeps> = { canType: atBox, deliver: undefined }
        // The first hour, every minute: gardenbot is asked within minutes, typed for real; helperbot's card is untouched.
        const first = await day(r, o, START, 1, 1)
        expect(submitted('gardenbot').length).toBe(1)
        expect(submitted('gardenbot')[0]).toContain(gard)
        expect(submitted('helperbot')).toEqual([])
        expect(await r.cardText('gardenbot', gard)).toContain(`for ${DAY} first'`)
        expect(readLedger(ledgerPath(r.home)).map(a => a.agent)).toEqual(['gardenbot'])
        // The next day helperbot is still stuck, all day: nothing typed, nothing written, a few lines an hour at most.
        const next = await day(r, o, START + 24 * 3_600_000, EVERY)
        expect(submitted('helperbot')).toEqual([])
        expect(await r.cardText('helperbot', help)).toBe(helpCard)
        for (const d of [first, next]) expect(Math.max(...d.perHour)).toBeLessThanOrEqual(4)
        // Unstuck: asked at once, typed for real.
        for (const f of ['draft', 'refuse', 'mode']) rmSync(join(session('helperbot'), f), { force: true })
        await writeFile(join(providerStateDir(r.home, 'helperbot'), 'inject.json'), '{}')
        for (let m = 0; m <= 10 && !submitted('helperbot').length; m++) await r.tick(new Date(START + 2 * 24 * 3_600_000 + m * 60_000), o)
        expect(submitted('helperbot').length).toBe(1)
        expect(await r.cardText('helperbot', help)).toContain("for 2026-12-10 first'")
      })
    }, 90000)
  }
})
