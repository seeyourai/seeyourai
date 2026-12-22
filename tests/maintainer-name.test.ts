// The Steward's username `maintainer` (docs/STEWARD.md): reserved for it, given once by `migrate`
// to an install made before, and shown as `host@<computer>`. Real files in a temp home; nothing
// sleeps, nothing is started.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { renameUsername, UsernameError } from '../src/agents/username-change.ts'
import { migrateMaintainerUsername } from '../src/host/make.ts'
import { assertNewBot } from '../src/agents/declaration.ts'
import { nameError, planBot, type NewBotDeps, type NewBotRequest } from '../src/new-agent/make.ts'
import { readBotNames, resolveBot } from '../src/agents/username.ts'
import { readMaintainerRecord, writeMaintainerRecord } from '../src/host/store.ts'
import { maintainerLabel, nameSaysMaintainer } from '../src/host/view.ts'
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
/** An install made before: the Steward named after its computer, with a record, a schedule and a chat. */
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

describe('steward, and the older host and maintainer, are reserved for the Steward', () => {
  const deps = (): NewBotDeps => ({ seeyouraiHome: bh, harnessDir: root, home: root, shortcut: null, hasSession: async () => false, which: () => null })
  const req = (name: string): NewBotRequest => ({ name, purpose: 'Notes.', where: 'new', consent: true } as NewBotRequest)

  test('the New agent page and `agent new` (planBot, nameError) refuse them for another agent', async () => {
    for (const n of ['steward', 'Steward', 'host', 'maintainer']) {
      expect(nameError(n), n).toContain('Steward')
      expect((await planBot(req(n), deps())).errors.name, n).toContain('kept for this computer')
    }
    expect(nameError('steward', true)).toBeNull()
    expect(nameError('steward-2')).toBeNull()
    expect((await planBot(req('helperbot'), deps())).errors.name).toBeUndefined()
  })

  test('`agent add` and `agent rename-id` refuse it, with nothing changed', async () => {
    await expect(assertNewBot(join(bh, 'bots'), 'steward')).rejects.toThrow(/Steward/)
    other('helperbot')
    const before = readFileSync(join(bh, 'bots', 'helperbot.env'), 'utf8')
    await expect(renameUsername(bh, 'helperbot', 'steward')).rejects.toBeInstanceOf(UsernameError)
    expect(readFileSync(join(bh, 'bots', 'helperbot.env'), 'utf8')).toBe(before)
  })

  test('the Steward itself may be renamed, and back to steward', async () => {
    await oldInstall()
    await renameUsername(bh, 'demo-mac', 'jarvis')
    await renameUsername(bh, 'demo-mac', 'steward')
    expect(usernameOf('demo-mac')).toBe('steward')
  })
})

describe('migrate gives an existing Steward the username steward, once', () => {
  const migrate = () => migrateMaintainerUsername({ seeyouraiHome: bh, now: () => 0 })

  test('one named after its computer: ID, folder, schedules and chat stay; the old name still reaches it', async () => {
    const dir = await oldInstall()
    expect(await migrate()).toContain('username is now steward')
    expect(usernameOf('demo-mac')).toBe('steward')
    expect(readBotNames(bh)[0]).toMatchObject({ name: 'demo-mac', id: ID, maintainer: true })
    expect(readFileSync(join(dir, 'schedules', 'daily.md'), 'utf8')).toContain('Check the disk.')
    expect(readFileSync(join(bh, 'channels', 'demo-mac', 'web', 'threads', 'main.jsonl'), 'utf8')).toContain('hello')
    expect(resolveBot(bh, 'demo-mac')?.name).toBe('demo-mac')
    expect(resolveBot(bh, 'steward')?.name).toBe('demo-mac')
    expect(readMaintainerRecord(bh)).toMatchObject({ id: ID, stewarded: '1970-01-01T00:00:00.000Z' })
  })

  for (const [name, username] of [['host', ''], ['host-2', ''], ['maintainer', ''], ['maintainer-2', ''], ['demo-mac', 'maintainer'], ['demo-mac', 'maintainer-2'], ['host', 'maintainer']] as const) {
    test(`an automatic name (${name}${username ? `, username ${username}` : ''}) takes steward, and still reaches it`, async () => {
      await oldInstall(name, username ? `BOT_USERNAME=${username}\n` : '')
      // what the earlier rename's migrate left behind
      if (username) await writeMaintainerRecord(bh, { id: ID, name, made: '', usernamed: '2026-01-01T00:00:00.000Z' })
      expect(await migrate()).toContain('username is now steward')
      expect(usernameOf(name)).toBe('steward')
      for (const old of [name, username || name]) expect(resolveBot(bh, old)?.name, old).toBe(name)
    })
  }

  test('an agent that now holds the dropped name wins over the alias', async () => {
    await oldInstall('demo-mac', 'BOT_USERNAME=maintainer-2\n')
    await migrate()
    other('maintainer-2')
    expect(resolveBot(bh, 'maintainer-2')?.name).toBe('maintainer-2')
  })

  test('safe to run twice; a later manual rename is never undone', async () => {
    await oldInstall()
    await migrate()
    const once = readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')
    expect(await migrate()).toBeNull()
    expect(readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')).toBe(once)
    await renameUsername(bh, 'demo-mac', 'demo-mac')
    expect(await migrate()).toBeNull()
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  for (const [what, extra] of [['a username', 'BOT_USERNAME=jarvis\n'], ['the username host, typed', 'BOT_USERNAME=host\n'], ['a display name', 'BOT_DISPLAY_NAME=Jarvis\n']] as const) {
    test(`an owner's choice is never changed: ${what}`, async () => {
      await oldInstall('demo-mac', extra)
      const before = readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')
      expect(await migrate()).toBeNull()
      expect(readFileSync(join(bh, 'bots', 'demo-mac.env'), 'utf8')).toBe(before)
    })
  }

  test('nor one they went back to: the made name, after another', async () => {
    await oldInstall()
    await renameUsername(bh, 'demo-mac', 'jarvis')
    await renameUsername(bh, 'demo-mac', 'demo-mac')
    expect(await migrate()).toBeNull()
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('nor the made name they went back to after `maintainer`', async () => {
    await oldInstall()
    await writeMaintainerRecord(bh, { id: ID, name: 'demo-mac', made: '', usernamed: '2026-01-01T00:00:00.000Z' })
    expect(await migrate()).toBeNull()
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('skips one that is not the one on record', async () => {
    declare('demo-mac', 'BOT_ROLE=maintainer\n')
    expect(await migrate()).toBeNull() // no record
    await writeMaintainerRecord(bh, { id: `bot_${'ee55'.repeat(8)}`, name: 'demo-mac', made: '' })
    expect(await migrate()).toBeNull() // another ID
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('busy: skipped with one line, then done at the next migrate', async () => {
    await oldInstall()
    let busy = true
    const said = await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => busy })
    expect(said).toContain('on a turn')
    expect(usernameOf('demo-mac')).toBe('demo-mac')
    expect(readMaintainerRecord(bh)?.stewarded).toBeUndefined()
    busy = false
    expect(await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => busy })).toContain('username is now steward')
  })

  test('refused (no write possible): skipped with a line, never thrown', async () => {
    await oldInstall()
    const says = await migrateMaintainerUsername({ seeyouraiHome: bh, isBusy: async () => { throw new Error('tmux is not answering') } })
    expect(says).toContain('tmux is not answering')
    expect(usernameOf('demo-mac')).toBe('demo-mac')
  })

  test('an ordinary agent already has steward: it is left alone, the Steward takes steward-2, and it says so', async () => {
    await oldInstall()
    other('steward')
    const said = await migrate()
    expect(said).toContain('steward-2')
    expect(said).toContain('already has steward')
    expect(usernameOf('demo-mac')).toBe('steward-2')
    expect(usernameOf('steward')).toBe('steward')
  })
})

describe('how it is shown', () => {
  test('the label is username@computer, from one helper', () => {
    expect(maintainerLabel('steward', 'demo-mac')).toBe('steward@demo-mac')
    expect(maintainerLabel('steward', '')).toBe('steward')
    expect(maintainerLabel('steward', null)).toBe('steward')
  })

  test('the status line: host@<computer>, or the display name the owner set', async () => {
    await oldInstall()
    await migrateMaintainerUsername({ seeyouraiHome: bh })
    expect(maintainerShown(bh, 'demo-host')).toBe('steward@demo-host')
    rmSync(join(bh, 'bots', 'demo-mac.env'))
    await oldInstall('demo-mac', 'BOT_DISPLAY_NAME=Jarvis\n')
    expect(maintainerShown(bh, 'demo-host')).toBe('Jarvis')
  })

  test('the page: own computer, a renamed computer is followed, display name wins, another computer', () => {
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'steward' }, { bot: 'helperbot' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('steward') // computer not known yet
    registerComputer('demo-host')
    expect(botLabel('demo-mac', 'demo-mac')).toBe('steward@demo-host')
    registerComputer('demo-laptop')
    expect(botLabel('demo-mac', 'demo-mac')).toBe('steward@demo-laptop')
    // a list with no name for it (a lone install) keeps the name the page came with
    for (const none of ['This computer', '', undefined]) registerComputer(none)
    expect(botLabel('demo-mac', 'demo-mac')).toBe('steward@demo-laptop')
    registerComputer('demo-host')
    expect(botLabel('helperbot', 'helperbot')).toBe('helperbot')
    // a list that does not say who the Steward is leaves it as it was
    registerNames([{ bot: 'demo-mac' }], { partial: true })
    expect(botLabel('demo-mac', 'demo-mac')).toBe('steward@demo-host')
    // a display name the owner set wins
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'steward', displayName: 'Jarvis' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('Jarvis')
    registerNames([{ bot: 'demo-mac', maintainer: true, username: 'steward' }])
    // another computer's Steward is named after its own computer
    registerNames([{ bot: 'steward@demo-linux', maintainer: true, remote: { host: 'demo-linux', bot: 'steward' } }])
    expect(botLabel('steward@demo-linux', 'steward')).toBe('steward@demo-linux')
    // no longer the Steward: back to its ID
    registerNames([{ bot: 'demo-mac' }])
    expect(botLabel('demo-mac', 'demo-mac')).toBe('demo-mac')
  })

  test('the name says steward: no second badge; a renamed one keeps it', () => {
    for (const n of ['steward', 'steward@demo-host', 'Steward@demo-host', 'steward-2@demo-host']) expect(nameSaysMaintainer(n), n).toBe(true)
    for (const n of ['host@demo-host', 'maintainer', 'Jarvis', 'jarvis@demo-host', 'demo-mac', 'maintainers-club']) expect(nameSaysMaintainer(n), n).toBe(false)
  })
})
