// The note after an answer the safety filter stopped (schedules/filtered-note.ts).

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../src/agents/config.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { filteredNote } from '../src/schedules/filtered-note.ts'
import { mkdtempSync } from './tmp'

const MIN = 60_000
const T0 = Date.parse('2026-01-11T10:00:00Z')

let ctx: BotContext
let file: string
let root: string
let sent: string[]
let busy: string | null

beforeEach(() => {
  const home = mkdtempSync(join(tmpdir(), 'filtered-note-'))
  const botDir = join(home, 'helperbot')
  root = join(home, 'projects')
  const proj = join(root, escapeCwd(botDir))
  mkdirSync(proj, { recursive: true })
  mkdirSync(join(botDir, '.watchdog'), { recursive: true })
  file = join(proj, 's.jsonl')
  ctx = { botDir, botName: 'helperbot', seeyouraiHome: home, stateDir: join(botDir, '.watchdog'), raw: {}, botCmd: 'claude' } as unknown as BotContext
  sent = []
  busy = null
})

const answer = (at: number, stop: string) =>
  writeFileSync(file, JSON.stringify({ type: 'assistant', uuid: `a-${at}`, timestamp: new Date(at).toISOString(), message: { stop_reason: stop, content: [{ type: 'text', text: 'SECRET-WORDS' }] } }) + '\n')

const look = (now: number) =>
  filteredNote(ctx, now, async () => {}, {
    projectsRoot: root,
    busy: async () => busy,
    run: async (_c, _n, _l, p) => (sent.push(p!.prompt), true),
  })

describe('the note after a filtered answer', () => {
  test('once, only while idle, and never the stopped words', async () => {
    answer(T0, 'refusal')
    busy = 'on a turn'
    expect(await look(T0 + MIN)).toBe(false)
    busy = null
    expect(await look(T0 + 2 * MIN)).toBe(true)
    expect(await look(T0 + 3 * MIN)).toBe(false)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('one answer of yours was stopped by the AI\'s safety filter. Do not retry that item or reword it.')
    expect(sent[0]).not.toContain('SECRET-WORDS')
  })

  test('none for a normal answer or an old stop', async () => {
    answer(T0, 'end_turn')
    expect(await look(T0 + MIN)).toBe(false)
    answer(T0, 'refusal')
    expect(await look(T0 + 61 * MIN)).toBe(false)
    expect(sent).toHaveLength(0)
  })

  test('at most three an hour, and a skipped one is not sent later', async () => {
    for (const m of [0, 1, 2, 3]) {
      answer(T0 + m * MIN, 'refusal')
      await look(T0 + m * MIN)
    }
    expect(sent).toHaveLength(3)
    expect(await look(T0 + 62 * MIN)).toBe(false)
    answer(T0 + 70 * MIN, 'refusal')
    expect(await look(T0 + 70 * MIN)).toBe(true)
  })
})
