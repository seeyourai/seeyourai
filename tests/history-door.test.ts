// The history piece through its door (src/history): off by default, one line at a time, secrets masked.

import { expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { historyFor, historyRoot, webHistoryOf, writeWebStore } from '../src/history/index.ts'
import { mkdtempSync } from './tmp'

const who = (home: string) => ({ home, bot: 'helperbot' })

test('off unless the agent asks for it, and never without a full folder path', () => {
  const home = mkdtempSync('history-door-')
  expect(historyFor({ BOT_DIR: home }, who(home))).toBeNull()
  expect(historyFor({ BOT_DIR: home, HISTORY_TO_REPO: 'off' }, who(home))).toBeNull()
  expect(historyFor({ BOT_DIR: 'agent', HISTORY_TO_REPO: 'on' }, who(home))).toBeNull()
  expect(historyFor({ BOT_DIR: home, HISTORY_TO_REPO: 'on' }, who(home))?.botDir).toBe(home)
})

test("a line is kept in the agent's folder, and a secret from its environment never is", async () => {
  const home = mkdtempSync('history-door-')
  const dir = join(home, 'agent')
  mkdirSync(dir)
  const history = historyFor({ BOT_DIR: dir, HISTORY_TO_REPO: 'on', MADE_UP_API_TOKEN: 'not-a-real-secret-12345' }, who(home))!
  await history.record('mail', 'otherbot', { ts: '2030-01-01T00:00:00Z', text: 'the token is not-a-real-secret-12345' })
  await history.record('mail', 'otherbot', { ts: '2030-01-01T00:00:01Z', text: 'second' })
  const lines = readFileSync(join(historyRoot(dir), 'mail', 'otherbot.jsonl'), 'utf8').trim().split('\n')
  expect(lines).toHaveLength(2)
  expect(lines[0]).toContain('the token is')
  expect(lines[0]).not.toContain('not-a-real-secret-12345')
})

test("the dashboard writes where the web channel said it keeps its threads", () => {
  const home = mkdtempSync('history-door-')
  const chat = join(home, 'chat')
  mkdirSync(chat)
  expect(webHistoryOf(chat, who(home))).toBeNull()
  writeWebStore(chat, home)
  expect(webHistoryOf(chat, who(home))?.botDir).toBe(home)
  writeWebStore(chat, null)
  expect(webHistoryOf(chat, who(home))).toBeNull()
  writeFileSync(join(chat, 'store.json'), '{"bro')
  expect(webHistoryOf(chat, who(home))).toBeNull()
})
