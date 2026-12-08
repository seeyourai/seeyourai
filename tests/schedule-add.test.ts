// `seeyourai schedules add|remove` logic (commands/schedule-add.ts). Temp folders only.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addScheduleCommand, removeScheduleCommand } from '../src/commands/schedule-add.ts'
import { parseCronFrontmatter, scheduleBody } from '../src/lib/bot/schedule-file.ts'
import { mkdtempSync } from './tmp'

let bot = ''
beforeEach(() => { bot = mkdtempSync(join(tmpdir(), 'syai-schedadd-')) })
afterEach(() => rmSync(bot, { recursive: true, force: true }))
const NOW = new Date(2026, 11, 7, 10, 0, 0)

test('adds a file in the format the tick reads, and says when it runs', async () => {
  const line = await addScheduleCommand(bot, { title: 'Water the tomatoes', cron: '0 8 * * 1-5', prompt: 'Remind Alex to water the tomatoes.' }, NOW)
  const text = readFileSync(join(bot, 'schedules', 'water-the-tomatoes.md'), 'utf8')
  expect(parseCronFrontmatter(text)).toBe('0 8 * * 1-5')
  expect(scheduleBody(text)).toContain('water the tomatoes')
  expect(line).toContain('schedules/water-the-tomatoes.md')
  expect(line).toContain('0 8 * * 1-5')
})

test('refuses a bad cron and writes nothing', async () => {
  await expect(addScheduleCommand(bot, { title: 'x', cron: '99 8 * * *', prompt: 'p' }, NOW)).rejects.toThrow(/outside/)
  await expect(addScheduleCommand(bot, { title: 'x', cron: 'every day', prompt: 'p' }, NOW)).rejects.toThrow(/five parts/)
  expect(existsSync(join(bot, 'schedules'))).toBe(false)
})

test('refuses missing parts and a taken name, never overwriting', async () => {
  await expect(addScheduleCommand(bot, { title: 'x', cron: '0 8 * * *' }, NOW)).rejects.toThrow(/usage/)
  await addScheduleCommand(bot, { title: 'Brief', cron: '0 8 * * *', prompt: 'first' }, NOW)
  await expect(addScheduleCommand(bot, { title: 'Brief', cron: '0 9 * * *', prompt: 'second' }, NOW)).rejects.toThrow(/already a schedule/)
  expect(readFileSync(join(bot, 'schedules', 'brief.md'), 'utf8')).toContain('first')
})

test('remove moves the file to .trash and refuses an unknown name', async () => {
  await addScheduleCommand(bot, { title: 'Brief', cron: '0 8 * * *', prompt: 'p' }, NOW)
  const line = await removeScheduleCommand(bot, 'brief', NOW)
  expect(line).toContain('.trash')
  expect(existsSync(join(bot, 'schedules', 'brief.md'))).toBe(false)
  expect(readdirSync(join(bot, 'schedules', '.trash')).length).toBe(1)
  await expect(removeScheduleCommand(bot, 'brief', NOW)).rejects.toThrow()
})
