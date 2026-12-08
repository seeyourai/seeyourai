import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addBot, removeBot } from '../src/commands/bots.ts'
import { removeDeclaration } from '../src/commands/bot-lifecycle.ts'
import { readRetired, retireBotId, retiredFileOf, retiredIdError, RetiredListError } from '../src/lib/bot/retired-bots.ts'
import { mkdtempSync } from './tmp'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-retired-'))
  mkdirSync(join(home, 'bots'), { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('the retired list', () => {
  test('missing = empty; a retire is written once, with its time', async () => {
    expect(readRetired(home)).toEqual({})
    await retireBotId(home, 'helperbot', new Date('2026-12-01T10:00:00Z'))
    await retireBotId(home, 'helperbot', new Date('2026-12-05T10:00:00Z'))
    expect(readRetired(home)).toEqual({ helperbot: '2026-12-01T10:00:00.000Z' })
    expect(retiredIdError(home, 'HelperBot')).toContain('HelperBot2')
  })

  test('corrupt = throws', () => {
    writeFileSync(retiredFileOf(home), 'garbage')
    expect(() => readRetired(home)).toThrow(RetiredListError)
  })

  test('removeDeclaration retires the ID; the folder is not touched; addBot then refuses it', async () => {
    await addBot(join(home, 'bots'), 'helperbot')
    mkdirSync(join(home, 'checkouts', 'gardenbot'), { recursive: true })
    await removeDeclaration(join(home, 'bots'), 'helperbot', null)
    expect(Object.keys(readRetired(home))).toEqual(['helperbot'])
    await expect(addBot(join(home, 'bots'), 'helperbot')).rejects.toThrow(/removed/)
    await expect(addBot(join(home, 'bots'), 'helperbot', {})).rejects.toThrow(/helperbot2/)
    await expect(addBot(join(home, 'bots'), 'gardenbot')).rejects.toThrow(/still on disk/)
    expect(await addBot(join(home, 'bots'), 'helperbot2')).toContain('helperbot2.env')
  })

  test('a bot that does not exist is not retired', async () => {
    await expect(removeDeclaration(join(home, 'bots'), 'nobot', null)).rejects.toThrow()
    expect(readRetired(home)).toEqual({})
    expect(() => readFileSync(retiredFileOf(home))).toThrow()
    void removeBot
  })
})
