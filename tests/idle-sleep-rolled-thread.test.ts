// Idle sleep asks whether a web chat message came in lately (newestWebInMs). A thread that rolled into
// its archive (src/lib/channels/thread-roll.ts) may have its newest message of the person's there:
// the line that rolled it was the agent's own, or a reaction.

import { expect, test } from 'bun:test'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp'
import { newestWebInMs } from '../src/commands/idle-sleep.ts'
import { threadPath } from '../src/commands/chat.ts'
import { archiveDirOf } from '../src/lib/core/segments.ts'

const BOT = 'helperbot'

test('a message of the person\'s that a roll moved into the archive still counts as one that came in', () => {
  const home = mkdtempSync(join(tmpdir(), 'idle-roll-'))
  const live = threadPath(home, BOT, 'main')
  const now = Date.now()
  const inTs = new Date(now - 5_000).toISOString()
  const outTs = new Date(now - 2_000).toISOString()
  mkdirSync(archiveDirOf(live), { recursive: true })
  const archive = join(archiveDirOf(live), '2031-01.jsonl')
  writeFileSync(archive, `${JSON.stringify({ direction: 'in', id: 'msg-a', text: 'are you there?', ts: inTs })}\n`)
  utimesSync(archive, new Date(now - 5_000), new Date(now - 5_000))
  writeFileSync(live, `${JSON.stringify({ direction: 'out', id: 'msg-b', text: 'an earlier answer', ts: outTs })}\n`)
  expect(newestWebInMs(home, BOT, now - 60_000)).toBe(Date.parse(inTs))
})

test('no archive: as before', () => {
  const home = mkdtempSync(join(tmpdir(), 'idle-roll-'))
  const live = threadPath(home, BOT, 'main')
  mkdirSync(join(live, '..'), { recursive: true })
  const ts = new Date(Date.now() - 1_000).toISOString()
  writeFileSync(live, `${JSON.stringify({ direction: 'in', id: 'msg-a', text: 'hi', ts })}\n`)
  expect(newestWebInMs(home, BOT, Date.now() - 60_000)).toBe(Date.parse(ts))
  expect(newestWebInMs(home, BOT, Date.now() + 60_000)).toBeNull()
})
