import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renameUsername } from '../src/commands/bot-username.ts'
import { ingestRemoteRecord, messageBot } from '../src/commands/mail.ts'
import { BOT_ID_RE } from '../src/lib/bot/bot-id.ts'
import { readBotNames, readPastUsernames, resolveBot } from '../src/lib/bot/bot-username.ts'
import { renderBotEnvScaffold } from '../src/commands/bots.ts'
import { botIds } from '../src/migrations/002-bot-ids.ts'
import { runMigrations } from '../src/lib/core/migrations.ts'
import { COMPUTER_ID_RE, computerIdOf } from '../src/lib/system/computer-id.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let ch: ChannelServer | undefined
const ID = 'bot_' + 'a1'.repeat(16)
const ID2 = 'bot_' + 'b2'.repeat(16)

const envOf = (name: string) => readFileSync(join(home, 'bots', `${name}.env`), 'utf8')
function makeBot(name: string, extra = '') {
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', `${name}.env`), `BOT_ID=${name === 'helperbot' ? ID : ID2}\nBOT_CMD='claude'\n${extra}`)
  mkdirSync(join(home, 'checkouts', name), { recursive: true })
  mkdirSync(join(home, 'mail', name, 'inbox'), { recursive: true })
}
const snapshot = () => readdirSync(home, { recursive: true }).sort()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-username-'))
  home = join(root, 'home')
  mkdirSync(home, { recursive: true })
})
afterEach(async () => {
  await ch?.stop()
  ch = undefined
  rmSync(root, { recursive: true, force: true })
})

describe('a bot username', () => {
  test('changes the username only: the folder, mail box and ID stay, and no bot-forwards.json is written', async () => {
    makeBot('helperbot')
    const before = snapshot()
    const now = new Date('2026-12-08T10:00:00.000Z')
    const r = await renameUsername(home, 'helperbot', 'gardenbot', { now })
    expect(r.from).toBe('helperbot')
    expect(envOf('helperbot')).toContain('BOT_USERNAME=gardenbot')
    expect(envOf('helperbot')).toContain(`BOT_ID=${ID}`)
    expect(snapshot()).toEqual(before) // nothing was moved or made, the declaration was edited in place
    expect(existsSync(join(home, 'bot-forwards.json'))).toBe(false)
    expect(readBotNames(home)[0]).toEqual({ name: 'helperbot', id: ID, username: 'gardenbot' })
  })

  test('only the current username, name, and ID resolve; dropped usernames are not forwarded', async () => {
    makeBot('helperbot')
    const now = new Date('2026-12-08T10:00:00.000Z')
    await renameUsername(home, 'helperbot', 'gardenbot', { now })
    await renameUsername(home, 'helperbot', 'tripbot', { now })
    for (const ref of ['tripbot', 'helperbot', ID]) expect(resolveBot(home, ref)?.name).toBe('helperbot')
    expect(resolveBot(home, 'gardenbot')).toBeNull()
    expect(resolveBot(home, 'nobody')).toBeNull()
    expect(existsSync(join(home, 'bot-forwards.json'))).toBe(false)
    expect(readPastUsernames(home)).toEqual({
      gardenbot: { id: ID, name: 'helperbot', until: '2026-12-08T10:00:00Z' },
    })
  })

  test('rename then send to old name bounces loudly with a hint; send by name returns ID; send by ID unchanged', async () => {
    makeBot('helperbot')
    makeBot('otherbot')
    await renameUsername(home, 'helperbot', 'pr-watcher', { now: new Date('2026-12-08T09:00:00Z') })
    await renameUsername(home, 'helperbot', 'pr-reviewer', { now: new Date('2026-12-08T10:00:00Z') })

    // messageBot: old name bounces with hint
    const bounce = await messageBot(home, join(home, 'bots'), 'pr-watcher', 'hi', { from: 'otherbot' }).catch((e: Error) => e)
    expect(bounce).toBeInstanceOf(Error)
    expect((bounce as Error).message).toBe(
      `No agent is called pr-watcher now. helperbot (${ID}) used it until 2026-12-08T10:00:00Z; send to its ID or its new name pr-reviewer.`,
    )

    // messageBot: send by new name succeeds, stores ID/mailbox, and returns deliveredTo
    const byName = await messageBot(home, join(home, 'bots'), 'pr-reviewer', 'hi name', { from: 'otherbot' })
    expect(byName.to).toBe('helperbot')
    expect(byName.deliveredTo).toBe(`pr-reviewer (${ID})`)

    // messageBot: send by ID works as before without deliveredTo
    const byId = await messageBot(home, join(home, 'bots'), ID, 'hi id', { from: 'otherbot' })
    expect(byId.to).toBe('helperbot')
    expect(byId.deliveredTo).toBeUndefined()
    expect(readdirSync(join(home, 'mail', 'helperbot', 'inbox')).length).toBe(2)

    // Real mail channel send_mail tool
    ch = startChannelServer('channels/mail/server.ts', {
      BOT_NAME: 'otherbot',
      BOT_MAIL_DIR: join(home, 'mail'),
      SEEYOURAI_HOME: home,
    })
    await ch.handshake()

    const rOld = await ch.call('tools/call', { name: 'send_mail', arguments: { to: 'pr-watcher', body: 'to old' } }) as { isError?: boolean; content: { text: string }[] }
    expect(rOld.isError).toBe(true)
    expect(rOld.content[0]!.text).toBe(
      `No agent is called pr-watcher now. helperbot (${ID}) used it until 2026-12-08T10:00:00Z; send to its ID or its new name pr-reviewer.`,
    )

    const rName = await ch.call('tools/call', { name: 'send_mail', arguments: { to: 'pr-reviewer', body: 'to name' } }) as { isError?: boolean; content: { text: string }[] }
    expect(rName.isError).toBeUndefined()
    expect(rName.content[0]!.text).toContain(`delivered to pr-reviewer (${ID})`)

    const rId = await ch.call('tools/call', { name: 'send_mail', arguments: { to: ID, body: 'to id' } }) as { isError?: boolean; content: { text: string }[] }
    expect(rId.isError).toBeUndefined()
    expect(rId.content[0]!.text).toContain('sent to helperbot (id ')
    expect(rId.content[0]!.text).not.toContain('delivered to')
  })

  test('a dropped username is free at once: a new agent can take it and receive its mail', async () => {
    makeBot('helperbot')
    makeBot('otherbot')
    await renameUsername(home, 'helperbot', 'pr-watcher', { now: new Date('2026-12-08T09:00:00Z') })
    await renameUsername(home, 'helperbot', 'pr-reviewer', { now: new Date('2026-12-08T10:00:00Z') })

    // otherbot takes the dropped name immediately without --reuse-retired-id
    await renameUsername(home, 'otherbot', 'pr-watcher')
    expect(resolveBot(home, 'pr-watcher')?.name).toBe('otherbot')

    const r = await messageBot(home, join(home, 'bots'), 'pr-watcher', 'for the new owner', { from: 'helperbot' })
    expect(r.to).toBe('otherbot')
    expect(r.deliveredTo).toBe(`pr-watcher (${ID2})`)
    expect(readdirSync(join(home, 'mail', 'otherbot', 'inbox')).length).toBe(1)
    expect(readdirSync(join(home, 'mail', 'helperbot', 'inbox')).length).toBe(0)
  })

  test('existing bot-forwards.json is ignored for delivery, left untouched, and used as fallback hint', async () => {
    makeBot('helperbot')
    makeBot('otherbot')
    await renameUsername(home, 'helperbot', 'pr-reviewer')
    const legacy = JSON.stringify({ forwards: { 'legacy-name': ID } }, null, 2) + '\n'
    writeFileSync(join(home, 'bot-forwards.json'), legacy)

    expect(resolveBot(home, 'legacy-name')).toBeNull()
    const bounce = await messageBot(home, join(home, 'bots'), 'legacy-name', 'hi', { from: 'otherbot' }).catch((e: Error) => e)
    expect((bounce as Error).message).toBe(
      `No agent is called legacy-name now. helperbot (${ID}) used it before; send to its ID or its new name pr-reviewer.`,
    )
    expect(readFileSync(join(home, 'bot-forwards.json'), 'utf8')).toBe(legacy)
  })

  test('cross-host ingest resolves current username and bounces dropped username', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'pr-watcher', { now: new Date('2026-12-08T09:00:00Z') })
    await renameUsername(home, 'helperbot', 'pr-reviewer', { now: new Date('2026-12-08T10:00:00Z') })

    const stored = await ingestRemoteRecord(home, { from: 'peer', to: 'pr-reviewer', body: 'hello' }, { botsDir: join(home, 'bots'), originHost: 'demo-host' })
    expect(stored.to).toBe('helperbot')
    expect(readdirSync(join(home, 'mail', 'helperbot', 'inbox')).length).toBe(1)

    await expect(
      ingestRemoteRecord(home, { from: 'peer', to: 'pr-watcher', body: 'hello' }, { botsDir: join(home, 'bots'), originHost: 'demo-host' }),
    ).rejects.toThrow(`No agent is called pr-watcher now. helperbot (${ID}) used it until 2026-12-08T10:00:00Z; send to its ID or its new name pr-reviewer.`)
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

  test('a failure while saving writes no past-username history', async () => {
    makeBot('helperbot')
    await renameUsername(home, 'helperbot', 'gardenbot')
    expect(existsSync(join(home, 'past-usernames.json'))).toBe(false)
    chmodSync(join(home, 'bots', 'helperbot.env'), 0o444) // the declaration cannot be written
    const err = await renameUsername(home, 'helperbot', 'tripbot').catch((e: Error) => e)
    chmodSync(join(home, 'bots', 'helperbot.env'), 0o600)
    expect((err as Error).message).toContain('nothing was changed')
    expect(existsSync(join(home, 'past-usernames.json'))).toBe(false)
    expect(envOf('helperbot')).toContain('BOT_USERNAME=gardenbot')
  })

  test('refuses a name that is currently taken: an ID, a name, a username, or a removed bot', async () => {
    makeBot('helperbot')
    makeBot('otherbot', 'BOT_USERNAME=sparky\n')
    writeFileSync(join(home, 'retired-bots.json'), JSON.stringify({ bots: { oldbot: '2026-12-01T10:00:00.000Z' } }))
    const refuse = async (to: string, o = {}) => ((await renameUsername(home, 'helperbot', to, o).catch((e: Error) => e)) as Error).message
    expect(await refuse('otherbot')).toContain("an agent's name")
    expect(await refuse('SPARKY')).toContain("otherbot's username")
    expect(await refuse(ID2)).toContain('already')
    expect(await refuse('oldbot')).toContain('removed')
    expect(await refuse('bad name')).toContain('not a username')
    expect(await refuse('seeyourai')).toContain('own command')
    expect(envOf('helperbot')).not.toContain('BOT_USERNAME')
    // A removed bot's name can be taken on purpose.
    await renameUsername(home, 'helperbot', 'oldbot', { reuseRetired: true })
    expect(envOf('helperbot')).toContain('BOT_USERNAME=oldbot')
  })
})


describe('bot IDs', () => {
  test('a new bot is made with a unique ID', () => {
    const a = /^BOT_ID=(.*)$/m.exec(renderBotEnvScaffold('helperbot'))![1]!
    const b = /^BOT_ID=(.*)$/m.exec(renderBotEnvScaffold('helperbot'))![1]!
    expect(a).toMatch(BOT_ID_RE)
    expect(a.startsWith('agent_')).toBe(true)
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
    expect(id.startsWith('agent_')).toBe(true)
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
