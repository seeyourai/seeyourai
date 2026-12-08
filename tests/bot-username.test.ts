import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renameUsername } from '../src/commands/bot-username.ts'
import { messageBot } from '../src/commands/mail.ts'
import { readForwards } from '../src/lib/bot/bot-forwards.ts'
import { BOT_ID_RE } from '../src/lib/bot/bot-id.ts'
import { readBotNames, resolveBot } from '../src/lib/bot/bot-username.ts'
import { renderBotEnvScaffold } from '../src/commands/bots.ts'
import { botIds } from '../src/migrations/002-bot-ids.ts'
import { runMigrations } from '../src/lib/core/migrations.ts'
import { COMPUTER_ID_RE, computerIdOf } from '../src/lib/system/computer-id.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
const ID = 'bot_' + 'a1'.repeat(16)

const envOf = (name: string) => readFileSync(join(home, 'bots', `${name}.env`), 'utf8')
function makeBot(name: string, extra = '') {
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', `${name}.env`), `BOT_ID=${name === 'helperbot' ? ID : 'bot_' + 'b2'.repeat(16)}\nBOT_CMD='claude'\n${extra}`)
  mkdirSync(join(home, 'checkouts', name), { recursive: true })
  mkdirSync(join(home, 'mail', name, 'inbox'), { recursive: true })
}
const snapshot = () => readdirSync(home, { recursive: true }).sort()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-username-'))
  home = join(root, 'home')
  mkdirSync(home, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('a bot username', () => {
  test('changes the username only: the folder, mail box and ID stay', async () => {
    makeBot('helperbot')
    const before = snapshot()
    const r = await renameUsername(home, 'helperbot', 'gardenbot')
    expect(r.from).toBe('helperbot')
    expect(envOf('helperbot')).toContain('BOT_USERNAME=gardenbot')
    expect(envOf('helperbot')).toContain(`BOT_ID=${ID}`)
    expect(snapshot()).toEqual(before) // nothing was moved or made, the declaration was edited in place
    expect(readBotNames(home)[0]).toEqual({ name: 'helperbot', id: ID, username: 'gardenbot' })
  })

  test('the new username, the old one, the name and the ID all find the bot', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    await renameUsername(home, 'helperbot', 'tripbot')
    for (const ref of ['tripbot', 'gardenbot', 'helperbot', ID]) expect(resolveBot(home, ref)?.name).toBe('helperbot')
    expect(resolveBot(home, 'nobody')).toBeNull()
    expect(readForwards(home)).toEqual({ gardenbot: ID }) // the old username forwards to the ID; the name needs none
  })

  test('mail to the new and the old username arrives in the one mail box', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    await renameUsername(home, 'helperbot', 'tripbot')
    for (const to of ['tripbot', 'gardenbot', 'helperbot']) await messageBot(home, join(home, 'bots'), to, `hi ${to}`, { from: 'otherbot' })
    expect(readdirSync(join(home, 'mail', 'helperbot', 'inbox')).length).toBe(3)
    expect(existsSync(join(home, 'mail', 'gardenbot'))).toBe(false)
  })

  test('taking an old username back drops its forward', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    await renameUsername(home, 'helperbot', 'helperbot')
    expect(envOf('helperbot')).not.toContain('BOT_USERNAME')
    await renameUsername(home, 'helperbot', 'gardenbot')
    await renameUsername(home, 'helperbot', 'tripbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    expect(readForwards(home)).toEqual({ tripbot: ID })
  })

  test('a dry run changes nothing and says what would change', async () => {
    makeBot('helperbot')
    const before = { files: snapshot(), env: envOf('helperbot') }
    const r = await renameUsername(home, 'helperbot', 'gardenbot', { dryRun: true })
    expect(r.dryRun).toBe(true)
    expect(r.changes.join(' ')).toContain('gardenbot')
    expect(snapshot()).toEqual(before.files)
    expect(envOf('helperbot')).toBe(before.env)
  })

  test('a failure while saving takes the forward back out', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    const forwards = readForwards(home)
    chmodSync(join(home, 'bots', 'helperbot.env'), 0o444) // the declaration cannot be written
    const err = await renameUsername(home, 'helperbot', 'tripbot').catch((e: Error) => e)
    chmodSync(join(home, 'bots', 'helperbot.env'), 0o600)
    expect((err as Error).message).toContain('nothing was changed')
    expect(readForwards(home)).toEqual(forwards)
    expect(envOf('helperbot')).toContain('BOT_USERNAME=gardenbot')
  })

  test('refuses a name that is taken: an ID, a name, a username, a removed bot, another bot\'s old username', async () => {
    makeBot('helperbot')
    makeBot('otherbot', 'BOT_USERNAME=sparky\n')
    writeFileSync(join(home, 'retired-bots.json'), JSON.stringify({ bots: { oldbot: '2026-12-01T10:00:00.000Z' } }))
    const refuse = async (to: string, o = {}) => ((await renameUsername(home, 'helperbot', to, o).catch((e: Error) => e)) as Error).message
    expect(await refuse('otherbot')).toContain("a bot's name")
    expect(await refuse('SPARKY')).toContain("otherbot's username")
    expect(await refuse('bot_' + 'b2'.repeat(16))).toContain('already')
    expect(await refuse('oldbot')).toContain('removed')
    expect(await refuse('bad name')).toContain('not a username')
    expect(await refuse('seeyourai')).toContain('own command')
    expect(envOf('helperbot')).not.toContain('BOT_USERNAME')
    // A removed bot's name can be taken on purpose.
    await renameUsername(home, 'helperbot', 'oldbot', { reuseRetired: true })
    expect(envOf('helperbot')).toContain('BOT_USERNAME=oldbot')
    // An earlier username of another bot is refused too.
    await renameUsername(home, 'otherbot', 'zed')
    expect(await refuse('sparky')).toContain("another bot's username")
  })
})


describe('bot IDs', () => {
  test('a new bot is made with a unique ID', () => {
    const a = /^BOT_ID=(.*)$/m.exec(renderBotEnvScaffold('helperbot'))![1]!
    const b = /^BOT_ID=(.*)$/m.exec(renderBotEnvScaffold('helperbot'))![1]!
    expect(a).toMatch(BOT_ID_RE)
    expect(a).not.toBe(b)
  })

  test('the migration gives each bot an ID, once, and moves nothing', async () => {
    mkdirSync(join(home, 'bots'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), "BOT_CMD='claude'\n")
    writeFileSync(join(home, 'bots', 'gardenbot.env'), `BOT_ID=${ID}\n`)
    mkdirSync(join(home, 'checkouts', 'helperbot'), { recursive: true })
    const ctx = { home, version: '2026.12.99' }
    const dry = await botIds.dryRun(ctx)
    expect(dry).toEqual(['would give helperbot an ID'])
    expect(envOf('helperbot')).not.toContain('BOT_ID')
    const files = snapshot()
    const r = await runMigrations([botIds], ctx)
    expect(r[0]!.status).toBe('applied')
    const id = /^BOT_ID=(.*)$/m.exec(envOf('helperbot'))![1]!
    expect(id).toMatch(BOT_ID_RE)
    expect(envOf('gardenbot')).toBe(`BOT_ID=${ID}\n`)
    expect(envOf('helperbot')).toContain("BOT_CMD='claude'")
    expect(snapshot().filter(f => !String(f).startsWith('brain'))).toEqual(files)
    await botIds.run(ctx) // again: the ID stays
    expect(envOf('helperbot')).toContain(`BOT_ID=${id}`)
  })
})

describe('computer ID', () => {
  test('is made once, and is the same on every later run', () => {
    const id = computerIdOf(home)
    expect(id).toMatch(COMPUTER_ID_RE)
    expect(computerIdOf(home)).toBe(id)
    expect(readFileSync(join(home, 'computer-id'), 'utf8').trim()).toBe(id)
  })

  test('does not depend on the hostname', () => {
    const before = computerIdOf(home)
    const hostname = process.env.HOSTNAME
    process.env.HOSTNAME = 'demo-host-renamed'
    try { expect(computerIdOf(home)).toBe(before) } finally { if (hostname === undefined) delete process.env.HOSTNAME; else process.env.HOSTNAME = hostname }
  })

  test('two installs get two IDs; a damaged file is not overwritten', () => {
    const other = join(root, 'other')
    expect(computerIdOf(other)).not.toBe(computerIdOf(home))
    const junk = join(root, 'junk')
    mkdirSync(junk)
    writeFileSync(join(junk, 'computer-id'), 'not an id')
    expect(computerIdOf(junk)).toMatch(COMPUTER_ID_RE)
    expect(readFileSync(join(junk, 'computer-id'), 'utf8')).toBe('not an id')
  })
})
