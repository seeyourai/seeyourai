// The Host's username `maintainer` (docs/HOST.md): reserved for it, given once by `migrate`
// to an install made before, and shown as `host@<computer>`. Real files in a temp home; nothing
// sleeps, nothing is started.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { renameUsername, UsernameError } from '../src/commands/bot-username.ts'
import { migrateMaintainerUsername } from '../src/commands/maintainer.ts'
import { assertNewBot } from '../src/commands/bots.ts'
import { nameError, planBot, type NewBotDeps, type NewBotRequest } from '../src/commands/bot-new.ts'
import { readBotNames, resolveBot } from '../src/lib/bot/bot-username.ts'
import { readMaintainerRecord, writeMaintainerRecord } from '../src/lib/bot/maintainer-store.ts'
import { maintainerLabel, nameSaysMaintainer } from '../src/lib/bot/maintainer-name.ts'
import { maintainerShown } from '../src/cli/maintainer-cli.ts'
import { botLabel, registerComputer, registerNames } from '../src/ui/bot-names.ts'

let root: string
let bh: string
const ID = `bot_${'ab12'.repeat(8)}`

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-mname-')))
  bh = join(root, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function declare(name: string, extra = '', id = ID): string {
  const dir = join(root, 'agents', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_ID=${id}\nBOT_DIR=${dir}\nBOT_CMD='claude'\n${extra}`)
  return dir
}
/** An install made before: the Host named after its computer, with a record, a schedule and a chat. */
async function oldInstall(name = 'demo-mac', extra = ''): Promise<string> {
  const dir = declare(name, `BOT_ROLE=maintainer\n${extra}`)
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'schedules', 'daily.md'), '---\ncron: 0 9 * * *\n---\nCheck the disk.\n')
  mkdirSync(join(bh, 'channels', name, 'web', 'threads'), { recursive: true })
  writeFileSync(join(bh, 'channels', name, 'web', 'threads', 'main.jsonl'), '{"id":"m1","text":"hello"}\n')
  await writeMaintainerRecord(bh, { id: ID, name, made: '2026-01-01T00:00:00.000Z' })
  return dir
}
const usernameOf = (name: string) => readBotNames(bh).find(b => b.name === name)!.username
const other = (name: string) => declare(name, '', `bot_${'cd34'.repeat(8)}`)

describe('maintainer is reserved for the Host', () => {
  const deps = (): NewBotDeps => ({ seeyouraiHome: bh, harnessDir: root, home: root, shortcut: null, hasSession: async () => false, which: () => null })
  const req = (name: string): NewBotRequest => ({ name, purpose: 'Notes.', where: 'new', consent: true } as NewBotRequest)

  test('the New agent page and `agent new` (planBot, nameError) refuse it for another agent', async () => {
    expect(nameError('host')).toContain('Host')
    expect(nameError('Host')).toContain('Host')
    expect(nameError('host', true)).toBeNull()
    expect(nameError('host-2')).toBeNull()
    expect((await planBot(req('host'), deps())).errors.name).toContain('kept for this computer')
    expect((await planBot(req('helperbot'), deps())).errors.name).toBeUndefined()
  })

  test('`agent add` refuses it', async () => {
    await expect(assertNewBot(join(bh, 'bots'), 'host')).rejects.toThrow(/Host/)
  })

  test('`agent rename-id` refuses it for another agent, with nothing changed', async () => {
    other('helperbot')
    const before = readFileSync(join(bh, 'bots', 'helperbot.env'), 'utf8')
    await expect(renameUsername(bh, 'helperbot', 'host')).rejects.toBeInstanceOf(UsernameError)
    await expect(renameUsername(bh, 'helperbot', 'Host')).rejects.toThrow(/Host/)
    expect(readFileSync(join(bh, 'bots', 'helperbot.env'), 'utf8')).toBe(before)
  })

  test('the Host itself may be renamed, and back to maintainer', async () => {
    await oldInstall()
    await renameUsername(bh, 'demo-mac', 'jarvis')
    expect(usernameOf('demo-mac')).toBe('jarvis')
    await renameUsername(bh, 'demo-mac', 'host')
    expect(usernameOf('demo-mac')).toBe('host')
  })
})

describe('migrate gives an old Host the username maintainer, once (never host)', () => {
  test('renames the automatic one: ID, folder, schedules and chat stay; the old name still reaches it', async () => {
    const dir = await oldInstall()
    const idBefore = readBotNames(bh)[0]!.id
    const said = await migrateMaintainerUsername({ seeyouraiHome: bh, now: () => 0 })
    expect(said).toContain('username is now maintainer')
    expect(usernameOf('demo-mac')).toBe('maintainer')
    expect(readBotNames(bh)[0]).toMatchObject({ name: 'demo-mac', id: idBefore, maintainer: true })
    // nothing moved: the folder, its schedule, its chat and its declaration are where they were
    expect(readFileSync(join(dir, 'schedules', 'daily.md'), 'utf8')).toContain('Check the disk.')
    expect(readFileSync(join(bh, 'channels', 'demo-mac', 'web', 'threads', 'main.jsonl'), 'utf8')).toContain('hello')
    expect(existsSync(join(bh, 'bots', 'demo-mac.env'))).toBe(true)
    // the old name is its ID here, so links and mail to it still resolve to the same agent
    expect(resolveBot(bh, 'demo-mac')?.name).toBe('demo-mac')
    expect(resolveBot(bh, 'maintainer')?.name).toBe('demo-mac')
    expect(readMaintainerRecord(bh)).toMatchObject({ id: ID, name: 'demo-mac', usernamed: '1970-01-01T00:00:00.000Z' })
  })

  test('safe to run twice; a later manual rename is never undone', async () => {
    await oldInstall()
    await migrateMaintainerUsername({ seeyouraiHome: bh })
    const once = readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')).toBe(once)
    await renameUsername(bh, 'demo-mac', 'jarvis')
    await renameUsername(bh, 'demo-mac', 'demo-mac')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('skips one the owner renamed (username or display name)', async () => {
    await oldInstall('demo-mac', 'BOT_USERNAME=jarvis\n')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(usernameOf('demo-mac')).toBe('jarvis')
    rmSync(join(bh, 'bots', 'demo-mac.env'))
    await oldInstall('demo-mac', 'BOT_DISPLAY_NAME=Jarvis\n')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(usernameOf('demo-mac')).toBe('demo-mac')
    expect(readMaintainerRecord(bh)?.usernamed).toBeUndefined()
  })

  test('skips one that is not the one on record', async () => {
    declare('demo-mac', 'BOT_ROLE=maintainer\n')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull() // no record
    await writeMaintainerRecord(bh, { id: `bot_${'ee55'.repeat(8)}`, name: 'demo-mac', made: '' })
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull() // another ID
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('busy: skipped with one line, then done at the next migrate', async () => {
    await oldInstall()
    let busy = true
    const said = await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => busy })
    expect(said).toContain('on a turn')
    expect(said!.split('\n')).toHaveLength(1)
    expect(usernameOf('demo-mac')).toBe('demo-mac')
    expect(readMaintainerRecord(bh)?.usernamed).toBeUndefined()
    busy = false
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => busy })).toContain('username is now maintainer')
  })

  test('refused (no write possible): skipped with a line, never thrown', async () => {
    await oldInstall()
    const says = await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => { throw new Error('tmux is not answering') } })
    expect(says).toContain('tmux is not answering')
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('an ordinary agent already has maintainer: it is left alone, the Host takes maintainer-2, and it says so', async () => {
    await oldInstall()
    other('maintainer')
    const said = await migrateMaintainerUsername({ seeyouraiHome: bh })
    expect(said).toContain('maintainer-2')
    expect(said).toContain('already has maintainer')
    expect(usernameOf('demo-mac')).toBe('maintainer-2')
    expect(usernameOf('maintainer')).toBe('maintainer')
  })
})

describe('an existing maintainer username is kept', () => {
  test('migrate never renames it to host', async () => {
    await oldInstall('demo-mac', 'BOT_USERNAME=maintainer\n')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(usernameOf('demo-mac')).toBe('maintainer')
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh })).toBeNull()
    expect(usernameOf('demo-mac')).toBe('maintainer')
  })
})

describe('how it is shown', () => {
  test('the label is username@computer, from one helper', () => {
    expect(maintainerLabel('host', 'demo-mac')).toBe('host@demo-mac')
    expect(maintainerLabel('host', '')).toBe('host')
    expect(maintainerLabel('host', null)).toBe('host')
  })

  test('the status line: host@<computer>, or the display name the owner set', async () => {
    await oldInstall()
    await migrateMaintainerUsername({ seeyouraiHome: bh })
    expect(maintainerShown(bh, 'demo-host')).toBe('maintainer@demo-host')
    rmSync(join(bh, 'bots', 'demo-mac.env'))
    await oldInstall('demo-mac', 'BOT_DISPLAY_NAME=Jarvis\n')
    expect(maintainerShown(bh, 'demo-host')).toBe('Jarvis')
  })

  test('the page: own computer, a renamed computer is followed, display name wins, another computer', () => {
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'host' }, { bot: 'helperbot' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('host') // computer not known yet
    registerComputer('demo-host')
    expect(botLabel('demo-mac', 'demo-mac')).toBe('host@demo-host')
    registerComputer('demo-laptop')
    expect(botLabel('demo-mac', 'demo-mac')).toBe('host@demo-laptop')
    // a list with no name for it (a lone install) keeps the name the page came with
    for (const none of ['This computer', '', undefined]) registerComputer(none)
    expect(botLabel('demo-mac', 'demo-mac')).toBe('host@demo-laptop')
    registerComputer('demo-host')
    expect(botLabel('helperbot', 'helperbot')).toBe('helperbot')
    // a list that does not say who the Host is leaves it as it was
    registerNames([{ bot: 'demo-mac' }], { partial: true })
    expect(botLabel('demo-mac', 'demo-mac')).toBe('host@demo-host')
    // a display name the owner set wins
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'host', displayName: 'Jarvis' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('Jarvis')
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'host' }])
    // another computer's Host is named after its own computer
    registerNames([{ bot: 'host@demo-linux', maintainer: true, remote: { host: 'demo-linux', bot: 'host' } }])
    expect(botLabel('host@demo-linux', 'host')).toBe('host@demo-linux')
    // no longer the Host: back to its ID
    registerNames([{ bot: 'demo-mac' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('demo-mac')
  })

  test('the name says maintainer: no second badge; a renamed one keeps it', () => {
    for (const n of ['host', 'host@demo-host', 'Host@demo-host', 'host-2@demo-host']) expect(nameSaysMaintainer(n), n).toBe(true)
    for (const n of ['Jarvis', 'jarvis@demo-host', 'demo-mac', 'maintainers-club']) expect(nameSaysMaintainer(n), n).toBe(false)
  })
})
