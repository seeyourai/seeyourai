// pairCode: what the plugin's own /telegram:access pair does, so the page and the CLI pair the same way.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessBot, pairCode } from '../src/commands/access.ts'

let dir: string
let file: string
const NOW = 1_800_000_000_000
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'syai-pair-'))
  file = join(dir, 'access.json')
  writeFileSync(file, JSON.stringify({ dmPolicy: 'pairing', allowFrom: ['999'], groups: { '-100': { requireMention: true } }, mentionPatterns: ['hey'], pending: {
    a1b2c3: { senderId: '111111111', chatId: '111111111', createdAt: NOW - 60_000, expiresAt: NOW + 3_540_000, replies: 1 },
    old000: { senderId: '222222222', chatId: '222222222', createdAt: NOW - 7_200_000, expiresAt: NOW - 3_600_000, replies: 2 },
    weird1: { senderId: '../x', chatId: '333' },
  } }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))

test('allowed, the code gone, the rest kept, and the plugin told through approved/<id>', async () => {
  expect(await pairCode(file, 'a1b2c3', NOW)).toEqual({ senderId: '111111111', chatId: '111111111' })
  const s = saved()
  expect(s.allowFrom).toEqual(['999', '111111111'])
  expect(Object.keys(s.pending).sort()).toEqual(['old000', 'weird1'])
  expect(s.groups).toEqual({ '-100': { requireMention: true } })
  expect(s.mentionPatterns).toEqual(['hey'])
  expect(readFileSync(join(dir, 'approved', '111111111'), 'utf8')).toBe('111111111')
})

test('an expired code is refused and changes nothing', async () => {
  const before = readFileSync(file, 'utf8')
  await expect(pairCode(file, 'old000', NOW)).rejects.toThrow('expired')
  expect(readFileSync(file, 'utf8')).toBe(before)
})

test('an unknown code is refused', async () => {
  await expect(pairCode(file, 'nope', NOW)).rejects.toThrow("no pending code 'nope'")
})

test('a sender id that is not a plain number is never a file name', async () => {
  await pairCode(file, 'weird1', NOW)
  expect(existsSync(join(dir, 'approved'))).toBe(false)
  expect(saved().allowFrom).toContain('../x')
})

test('the CLI pair goes the same way', async () => {
  await accessBot(file, 'pair', 'a1b2c3')
  expect(existsSync(join(dir, 'approved', '111111111'))).toBe(true)
})
