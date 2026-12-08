// A bot on typed delivery is told, in a line of the harness's own, that mail waits
// (src/commands/typed-mail-notice.ts). Never who from or what it says.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mailNoticeText, typedMailNotice } from '../src/commands/typed-mail-notice.ts'
import { noteRunning } from '../src/lib/bot/provider.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import type { BotContext } from '../src/lib/bot/config.ts'
import type { InjectResult } from '../src/commands/inject.ts'
import { mkdtempSync } from './tmp'

let home: string
let ctx: BotContext
let typed: string[]
let answer: InjectResult
const noLog = async () => {}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-mailnotice-'))
  const botDir = join(home, 'bot')
  mkdirSync(join(home, 'mail', 'pip', 'inbox'), { recursive: true })
  mkdirSync(botDir)
  writeFileSync(join(botDir, '.mcp.json'), JSON.stringify({ mcpServers: { mail: { command: 'bun' } } }))
  ctx = makeTestCtx('pip', { seeyouraiHome: home, botDir, stateDir: join(botDir, '.watchdog'), botMailDir: join(home, 'mail'), childEnv: {} })
  typed = []
  answer = { ok: true }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const deps = { running: async () => true, type: async (t: string) => (typed.push(t), answer) }
const mail = (name: string) => writeFileSync(join(home, 'mail', 'pip', 'inbox', name), JSON.stringify({ from: 'peer', body: 'secret plan' }))

test('the words', () => {
  expect(mailNoticeText(1)).toBe('[See Your AI] 1 new mail is waiting. Read it with incoming_mail.')
  expect(mailNoticeText(3)).toBe('[See Your AI] 3 new mails are waiting. Read them with incoming_mail.')
})

test('a bot on channels is told nothing: its mail is pushed', async () => {
  noteRunning(ctx)
  mail('1-a.json')
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('none')
  expect(typed).toEqual([])
})

test('typed: told once per new mail, never what it says, and again after a new launch', async () => {
  noteRunning(ctx, { typed: true })
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('none') // nothing waits
  mail('1-a.json')
  mail('2-b.json')
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('typed')
  expect(typed).toEqual(['[See Your AI] 2 new mails are waiting. Read them with incoming_mail.'])
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('none')
  mail('3-c.json')
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('typed')
  expect(typed.at(-1)).toBe('[See Your AI] 3 new mails are waiting. Read them with incoming_mail.')
  expect(typed.join()).not.toContain('secret')
  expect(typed.join()).not.toContain('peer')
  // A new session hasn't heard of them.
  noteRunning(ctx, { typed: true })
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('typed')
})

test('a busy pane: tried again next minute', async () => {
  noteRunning(ctx, { typed: true })
  mail('1-a.json')
  answer = { ok: false, wait: true, reason: 'busy' } as InjectResult
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('not-typed')
  answer = { ok: true }
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('typed')
  expect(readFileSync(join(home, 'providers', 'pip', 'mail-noticed'), 'utf8')).toBe('1-a.json\n')
})

test('no session, or no mail server: nothing', async () => {
  noteRunning(ctx, { typed: true })
  mail('1-a.json')
  expect(await typedMailNotice(ctx, noLog, { ...deps, running: async () => false })).toBe('none')
  writeFileSync(join(ctx.botDir, '.mcp.json'), '{"mcpServers":{}}')
  expect(await typedMailNotice(ctx, noLog, deps)).toBe('none')
  expect(typed).toEqual([])
})
