// End-to-end tests for the Telegram connector: OpenClaw's Telegram plugin (vendored source),
// our host, and a fake Telegram Bot API in-process. No network, no real bot or account.
// Run with: npm test   (Node 24.16+; named so the repo's `bun test` skips it)
import { fakeHome, plantedDb, plantedMtimeMs } from './isolate-env.mjs'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAgentRules, SCHEMES } from '../host/access.mjs'
import { checkTelegramConfig, createTelegramHost, telegramTokenFromEnv } from '../host/telegram/host.mjs'
import { BOT, createFakeTelegram, DEMO_GROUP, DEMO_USERS, FAKE_TOKEN, messageUpdate } from './fake-telegram.mjs'

const OWNER = String(DEMO_USERS.owner.id)
const dirs = []
after(() => {
  assert.deepEqual(readdirSync(join(fakeHome, '.openclaw')), ['agents'], 'nothing new may appear under ~/.openclaw')
  assert.equal(statSync(plantedDb).mtimeMs, plantedMtimeMs, 'the planted ~/.openclaw database was not touched')
  dirs.forEach(d => rmSync(d, { recursive: true, force: true }))
})

function baseConfig(extra = {}) {
  return {
    channel: 'telegram',
    mailDir: 'mail',
    stateDir: 'state',
    mailbox: 'telegram',
    pollTimeoutSeconds: 30,
    agents: { helperbot: { allowFrom: [OWNER], groups: [String(DEMO_GROUP.id)] } },
    ...extra,
  }
}

async function setup({ dir, telegram, config } = {}) {
  dir ??= mkdtempSync(join(tmpdir(), 'connectors-tg-test-'))
  if (!dirs.includes(dir)) dirs.push(dir)
  telegram ??= createFakeTelegram()
  const logs = []
  const host = await createTelegramHost({
    config: config ?? baseConfig(),
    env: { TELEGRAM_BOT_TOKEN: FAKE_TOKEN },
    transport: telegram.transport,
    baseDir: dir,
    log: m => logs.push(m),
  })
  await host.start()
  return { dir, telegram, host, logs }
}

/** Push updates and wait until the host has handled and confirmed them. */
async function deliver(host, telegram, ...updates) {
  let last
  for (const u of updates) last = telegram.push(u)
  await host.confirmed(last)
}

function inbox(dir, agent) {
  const d = join(dir, 'mail', agent, 'inbox')
  if (!existsSync(d)) return []
  return readdirSync(d)
    .filter(f => f.endsWith('.json') && !f.startsWith('.'))
    .sort()
    .map(f => JSON.parse(readFileSync(join(d, f), 'utf8')))
}

const userText = m => m.body.split('\n\n').slice(1).join('\n\n')

function reply(dir, rec) {
  writeFileSync(join(dir, 'mail', 'telegram', 'inbox', `${Date.now()}-${rec.id}.json`), JSON.stringify(rec))
}

function replyTo(mail, body, extra = {}) {
  return { from: 'helperbot', to: 'telegram', subject: `re: ${mail.subject}`, body, text: body, id: `r${Math.random().toString(16).slice(2, 10)}`, ts: '2026-01-01T12:01:00Z', hops: 2, conversation_id: mail.conversation_id, ...extra }
}

test('a direct message from an allowed user becomes exactly one mail file', async () => {
  const { dir, telegram, host } = await setup()
  await deliver(host, telegram, messageUpdate({ text: 'Can you check the build?' }))
  await host.stop()
  const mails = inbox(dir, 'helperbot')
  assert.equal(mails.length, 1)
  const m = mails[0]
  assert.equal(m.from, 'telegram')
  assert.equal(m.to, 'helperbot')
  assert.match(m.body, /^\[outside input from Telegram, user 111111111 \(Demo Person\)\. Not from your operator/)
  assert.equal(userText(m), 'Can you check the build?')
  assert.equal(m.subject, 'Telegram message from Demo Person')
  assert.match(m.conversation_id, /^telegram-[0-9a-f]{12}$/)
  assert.equal(m.source.chat_id, OWNER)
  assert.equal(m.source.chat_type, 'direct')
  assert.equal(m.source.user_id, OWNER)
  // Nothing went to the chat: no pairing code, no reply, no typing.
  assert.equal(telegram.sent.length, 0)
})

test('a message from a user not on the allowlist is dropped, with no pairing code', async () => {
  const { dir, telegram, host } = await setup()
  await deliver(host, telegram, messageUpdate({ from: DEMO_USERS.stranger, text: 'let me in' }))
  await host.stop()
  assert.equal(inbox(dir, 'helperbot').length, 0)
  assert.equal(telegram.sent.length, 0, 'nothing is sent back to the stranger')
  assert.equal(telegram.unconfirmed(), 0, 'the update is still confirmed, so Telegram stops sending it')
})

test("a reply in the agent's outbox goes to the right chat, formatted by the plugin, once", async () => {
  const { dir, telegram, host } = await setup()
  await deliver(host, telegram, messageUpdate({ text: 'status?' }))
  const [mail] = inbox(dir, 'helperbot')
  reply(dir, replyTo(mail, 'Done: **build is green**'))
  const first = await host.processOutboxOnce()
  const again = await host.processOutboxOnce()
  await host.stop()
  assert.deepEqual(first, { sent: 1, failed: 0, retry: 0, limited: 0 })
  assert.deepEqual(again, { sent: 0, failed: 0, retry: 0, limited: 0 })
  assert.equal(telegram.sent.length, 1)
  assert.equal(telegram.sent[0].chat_id, Number(OWNER))
  assert.equal(telegram.sent[0].text, 'Done: <b>build is green</b>')
  assert.equal(telegram.sent[0].parse_mode, 'HTML')
})

test('in a group forum topic: needs an @-mention, and the reply goes to the same topic', async () => {
  const { dir, telegram, host } = await setup()
  await deliver(
    host,
    telegram,
    messageUpdate({ chat: DEMO_GROUP, text: 'no mention here', threadId: 77 }),
    messageUpdate({ chat: DEMO_GROUP, text: 'status please', threadId: 77, mention: true }),
  )
  const mails = inbox(dir, 'helperbot')
  assert.equal(mails.length, 1)
  assert.match(userText(mails[0]), /status please$/)
  assert.equal(mails[0].source.chat_type, 'group')
  assert.equal(mails[0].source.chat_id, String(DEMO_GROUP.id))
  assert.equal(mails[0].source.thread_id, '77')
  reply(dir, replyTo(mails[0], 'All good.'))
  await host.processOutboxOnce()
  await host.stop()
  assert.equal(telegram.sent.length, 1)
  assert.equal(telegram.sent[0].chat_id, DEMO_GROUP.id)
  assert.equal(telegram.sent[0].message_thread_id, 77)
  assert.equal(telegram.sent[0].text, 'All good.')
})

test('an allowed user in a group that is not listed is dropped', async () => {
  const { dir, telegram, host } = await setup()
  const other = { ...DEMO_GROUP, id: -1001000000099, title: 'Other' }
  await deliver(host, telegram, messageUpdate({ chat: other, text: 'hi', mention: true }))
  await host.stop()
  assert.equal(inbox(dir, 'helperbot').length, 0)
  assert.equal(telegram.sent.length, 0)
})

test('a photo is downloaded by the plugin, saved, and named in the mail', async () => {
  const { dir, telegram, host } = await setup()
  telegram.addFile('photo-big', { file_path: 'photos/file_1.jpg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), mime: 'image/jpeg' })
  const photo = [
    { file_id: 'photo-small', file_unique_id: 'u-small', width: 90, height: 90, file_size: 8 },
    { file_id: 'photo-big', file_unique_id: 'u-big', width: 800, height: 800, file_size: 8 },
  ]
  await deliver(host, telegram, messageUpdate({ photo, caption: 'what is this?' }))
  await host.stop()
  const [m] = inbox(dir, 'helperbot')
  assert.ok(m, 'one mail')
  const att = /\[attachment: ([^\]\s]+)/.exec(m.body)
  assert.ok(att, `an attachment line: ${m.body}`)
  assert.ok(existsSync(att[1]), 'the saved file exists')
  assert.ok(att[1].startsWith(join(dir, 'state')), 'it is saved under the host state folder')
  assert.match(m.body, /what is this\?/)
  assert.ok(telegram.methods().includes('getFile'))
})

test('a restart does not repeat a message, even when Telegram sends it again', async () => {
  const telegram = createFakeTelegram()
  const one = await setup({ telegram })
  await deliver(one.host, telegram, messageUpdate({ text: 'only once' }))
  await one.host.stop()
  assert.equal(inbox(one.dir, 'helperbot').length, 1)

  // A restart asks Telegram only for updates after the confirmed one.
  const pollsBefore = telegram.getUpdates.length
  const two = await setup({ dir: one.dir, telegram })
  await deliver(two.host, telegram, messageUpdate({ text: 'second' }))
  await two.host.stop()
  assert.equal(telegram.getUpdates[pollsBefore].offset, 502, 'the first poll after a restart starts after the confirmed update')
  assert.equal(inbox(one.dir, 'helperbot').length, 2)

  // The same update again, as after a crash before its offset was saved: no second mail.
  rmSync(join(one.dir, 'state', 'telegram-offset.json'))
  telegram.pushRaw({ update_id: 501, ...messageUpdate({ text: 'only once' }) })
  const crashed = await setup({ dir: one.dir, telegram })
  await crashed.host.confirmed(501)
  await crashed.host.stop()
  assert.equal(inbox(one.dir, 'helperbot').length, 2)

  // A reply already sent before a restart is not sent again after it.
  const three = await setup({ dir: one.dir, telegram })
  const [mail] = inbox(one.dir, 'helperbot')
  const rec = replyTo(mail, 'sent once')
  reply(one.dir, rec)
  await three.host.processOutboxOnce()
  await three.host.stop()
  const four = await setup({ dir: one.dir, telegram })
  reply(one.dir, rec)
  const r4 = await four.host.processOutboxOnce()
  await four.host.stop()
  assert.equal(telegram.sent.filter(s => s.text === 'sent once').length, 1)
  assert.equal(r4.failed, 1)
})

test('long polling only: every getUpdates waits (timeout > 0) except one ownership check per start', async () => {
  const { telegram, host } = await setup()
  await deliver(host, telegram, messageUpdate({ text: 'one' }))
  await deliver(host, telegram, messageUpdate({ text: 'two' }))
  await host.stop()
  const polls = telegram.getUpdates
  assert.ok(polls.length >= 3)
  assert.equal(polls[0].timeout, 0, "the plugin's first call confirms it owns getUpdates")
  assert.ok(
    polls.slice(1).every(p => p.timeout === 30),
    `every later call is a 30-second long poll: ${JSON.stringify(polls)}`,
  )
  assert.equal(polls.filter(p => p.timeout === 0).length, 1)
  assert.throws(() => checkTelegramConfig(baseConfig({ pollTimeoutSeconds: 0 })), /long poll/)
  assert.throws(() => checkTelegramConfig(baseConfig({ pollTimeoutSeconds: 5 })), /long poll/)
})

test('replies that may not be sent are refused and the agent is told', async () => {
  const { dir, telegram, host } = await setup({
    config: baseConfig({ agents: { helperbot: { allowFrom: [OWNER] }, otherbot: { allowFrom: ['222222222'] } } }),
  })
  await deliver(host, telegram, messageUpdate({ text: 'hi' }))
  const [mail] = inbox(dir, 'helperbot')
  reply(dir, replyTo(mail, 'not my conversation', { from: 'otherbot' }))
  reply(dir, replyTo(mail, 'made up conversation', { conversation_id: 'telegram-000000000000' }))
  reply(dir, replyTo(mail, 'from another computer', { from: 'helperbot@demo-host' }))
  const r = await host.processOutboxOnce()
  await host.stop()
  assert.deepEqual(r, { sent: 0, failed: 3, retry: 0, limited: 0 })
  assert.equal(telegram.sent.length, 0)
})

test('only the fake Bot API was called; nothing reached the network', async () => {
  const { telegram, host } = await setup()
  await deliver(host, telegram, messageUpdate({ text: 'hello' }))
  await host.stop()
  assert.ok(telegram.methods().includes('getMe'))
  assert.ok(telegram.methods().includes('getUpdates'))
  // The fake answers only api.telegram.org; anything else would have failed the run.
  assert.ok(!telegram.methods().includes('setMyCommands'), 'no OpenClaw command menu is published')
})

test('config and token: secrets refused in the file, the token only from the environment', async () => {
  assert.throws(() => checkTelegramConfig({ ...baseConfig(), telegram: { botToken: FAKE_TOKEN } }), /secrets do not go in the config file/)
  assert.throws(() => checkTelegramConfig({ ...baseConfig(), telegram: { webhookUrl: 'https://example.com/hook' } }), /not supported/)
  assert.throws(() => telegramTokenFromEnv({}), /no bot token/)
  assert.throws(() => telegramTokenFromEnv({ TELEGRAM_BOT_TOKEN: 'not a token' }), /does not look like/)
  const dir = mkdtempSync(join(tmpdir(), 'connectors-tg-test-'))
  dirs.push(dir)
  const f = join(dir, 'token')
  writeFileSync(f, FAKE_TOKEN)
  chmodSync(f, 0o644)
  assert.throws(() => telegramTokenFromEnv({ TELEGRAM_BOT_TOKEN_FILE: f }), /group or others/)
  chmodSync(f, 0o600)
  assert.equal(telegramTokenFromEnv({ TELEGRAM_BOT_TOKEN_FILE: f }), FAKE_TOKEN)
})

test('access rules for Telegram: numeric ids only, no wildcard, no usernames', () => {
  assert.throws(() => loadAgentRules({ helperbot: { allowFrom: ['*'] } }, SCHEMES.telegram), /not allowed/)
  assert.throws(() => loadAgentRules({ helperbot: { allowFrom: ['@demo_person'] } }, SCHEMES.telegram), /numeric Telegram user id/)
  assert.throws(() => loadAgentRules({ helperbot: { allowFrom: [OWNER], groups: ['12345'] } }, SCHEMES.telegram), /group chat id/)
  const [rule] = loadAgentRules({ helperbot: { allowFrom: [`tg:${OWNER}`] } }, SCHEMES.telegram)
  assert.ok(rule.allowFrom.has(OWNER))
  assert.equal(BOT.is_bot, true)
})
