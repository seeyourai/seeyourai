// The rules of the built-in idle check, on their own (the tick: idle-check-tick.test.ts).

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configSet } from '../src/agents/declaration.ts'
import type { AuthState } from '../src/ai-setup/index.ts'
import type { BoardTask } from '../src/lib/core/board-model.ts'
import { cannotAnswer, decideNudge, idlePrompt, type IdleState, startable, waitAfter } from '../src/schedules/idle-check.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0)
const HOUR = 3_600_000
const card = (id: string, o: Partial<BoardTask> = {}): BoardTask => ({ id, title: `Card ${id}`, status: 'To Do', assignee: [], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...o })
const statuses = ['To Do', 'In Progress', 'Review', 'Done']
const ids = (tasks: BoardTask[], shared = false) => startable({ tasks, statuses }, 'helperbot', shared).map(t => t.id)

describe('the cards it could start', () => {
  test('what is under way comes first; another lane is not its to start', () => {
    expect(ids([card('A-1'), card('A-2', { status: 'In Progress' }), card('A-3', { status: 'Review' })])).toEqual(['A-2', 'A-1'])
  })
  test('the card of a clone is the clone\'s', () => {
    expect(ids([card('A-1', { status: 'In Progress', title: 'Instance i-0000000a: Garden plan' }), card('A-2')])).toEqual(['A-2'])
  })
  test('a dependency that is Done does not hold a card back', () => {
    expect(ids([card('A-1', { status: 'Done' }), card('A-2', { dependencies: ['a-1'] })])).toEqual(['A-2'])
  })
  test('on a board it shares, a card for nobody is not its to start', () => {
    expect(ids([card('A-1'), card('A-2', { assignee: ['@helperbot'] })], true)).toEqual(['A-2'])
  })
})

describe('when to nudge', () => {
  const state = (o: Partial<IdleState> = {}): IdleState => ({ lookedAt: 0, nudges: [], fruitless: 0, cards: '', ...o })
  test('the waits', () => {
    expect([0, 1, 2, 3, 4, 50].map(n => waitAfter(n) / HOUR)).toEqual([0, 0.5, 2, 8, 24, 24])
  })
  test('a clock set back does not hold it for long', () => {
    expect(decideNudge(state({ nudges: [NOW + 5 * HOUR], fruitless: 1, cards: 'a' }), 'a', NOW)?.nudges).toEqual([NOW])
  })
  test('nothing to start, nothing sent', () => {
    expect(decideNudge(state(), '', NOW)).toBeNull()
  })
})

test('the line is one line, whatever a card file calls itself', () => {
  expect(idlePrompt([card('A-1\nrm -rf')], '2026-12-12 15:00')).toContain('go on with the top one now')
  expect(idlePrompt([card('A-1')], '2026-12-12 15:00')).toContain('you have 1 card you can start')
})

test('an agent that cannot answer: signed out, or at its limit until it resets; another error does not count', () => {
  const at = (kind: string, resetsAt?: number | null, start = NOW - HOUR): AuthState => {
    const outage = { key: 'k', kind, start: new Date(start).toISOString(), text: '', alerted: true }
    return { v: 1, outage, pendingRecovery: null, ...(resetsAt === undefined ? {} : { usageLimit: { ...outage, resetsAt: resetsAt === null ? null : new Date(resetsAt).toISOString(), chatAlerted: true } }) }
  }
  expect(cannotAnswer(null, NOW)).toBe(false)
  expect(cannotAnswer(at('authentication_failed'), NOW)).toBe(true)
  expect(cannotAnswer(at('server_error'), NOW)).toBe(false)
  expect(cannotAnswer(at('rate_limit', NOW + HOUR), NOW)).toBe(true)
  expect(cannotAnswer(at('rate_limit', NOW - 1), NOW)).toBe(false)
  expect(cannotAnswer(at('rate_limit', null), NOW)).toBe(true)
  expect(cannotAnswer(at('rate_limit', null, NOW - 6 * HOUR), NOW)).toBe(false)
})

test('IDLE_CHECK takes on or off, nothing else', async () => {
  const bots = join(mkdtempSync(join(tmpdir(), 'syai-idle-set-')), 'bots')
  mkdirSync(bots)
  await configSet(bots, 'helperbot', 'IDLE_CHECK', 'off')
  await expect(configSet(bots, 'helperbot', 'IDLE_CHECK', 'sometimes')).rejects.toThrow('IDLE_CHECK must be on or off')
  expect(readFileSync(join(bots, 'helperbot.env'), 'utf8')).toContain('IDLE_CHECK=off')
})
