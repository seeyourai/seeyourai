// Framework alerts must reach the ADMIN even for a bot with no Telegram token —
// relayed through a token-holding bot (same host, deterministic, not hardcoded),
// or FAIL LOUD if the whole fleet has no token. The relay never obscures which
// bot the alert is about.
import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveOperatorTransport, localTokenHolders } from '../src/lib/channels/operator.ts'
import { resolveNotify } from '../src/commands/notify.ts'
import type { BotContext } from '../src/lib/bot/config.ts'
import { mkdtemp } from './tmp'

let home: string, botsDir: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-tx-'))
  botsDir = join(home, 'bots')
  await mkdir(botsDir, { recursive: true })
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})
const addBotEnv = (name: string, token?: string) =>
  writeFile(join(botsDir, `${name}.env`), token ? `TELEGRAM_BOT_TOKEN=${token}\n` : `BOT_DIR=/x\n`)
const setGlobal = (kv: string) => writeFile(join(home, 'config'), kv)

describe('resolveOperatorTransport', () => {
  test("a bot's own token wins — not relayed", () => {
    const t = resolveOperatorTransport('me', 'MYTOKEN', botsDir, home)
    expect(t).toEqual({ token: 'MYTOKEN', via: 'me', relayed: false })
  })

  test('no own token → relays through a SAME-HOST token-holder (deterministic pick)', async () => {
    await addBotEnv('alpha', 'TOK_A')
    await addBotEnv('zeta', 'TOK_Z')
    await addBotEnv('deltabot') // no token
    const t = resolveOperatorTransport('deltabot', undefined, botsDir, home)
    expect(t).toEqual({ token: 'TOK_A', via: 'alpha', relayed: true }) // sorted → alpha, not hardcoded
  })

  test('a configured OPERATOR_TRANSPORT_BOT is preferred over the default pick', async () => {
    await addBotEnv('alpha', 'TOK_A')
    await addBotEnv('relaybot', 'TOK_R')
    await setGlobal('OPERATOR_TRANSPORT_BOT=relaybot\n')
    const t = resolveOperatorTransport('deltabot', undefined, botsDir, home)
    expect(t!.via).toBe('relaybot')
  })

  test('no token anywhere in the fleet → null (caller must fail loud)', async () => {
    await addBotEnv('deltabot')
    await addBotEnv('otherbot')
    expect(resolveOperatorTransport('deltabot', undefined, botsDir, home)).toBeNull()
  })

  test('localTokenHolders only lists bots WITH a token, sorted', async () => {
    await addBotEnv('b', 'T1')
    await addBotEnv('a', 'T2')
    await addBotEnv('c') // none
    expect(localTokenHolders(botsDir).map(h => h.name)).toEqual(['a', 'b'])
  })
})

const ctx = (over: Partial<BotContext>): BotContext =>
  ({ botName: 'deltabot', seeyouraiHome: home, raw: {}, logFile: join(home, 'log'), ...over }) as BotContext

describe('resolveNotify — relay for a token-less bot', () => {
  test('no token + admin set + a fleet token-holder → telegram RELAYED to the admin', async () => {
    await addBotEnv('alphabot', 'BTOK')
    const p = resolveNotify(ctx({ telegramBotToken: undefined, operatorChatId: '123' }))
    expect(p.kind).toBe('telegram')
    if (p.kind === 'telegram') {
      expect(p.token).toBe('BTOK')
      expect(p.chatId).toBe('123') // still the ADMIN, from config
      expect(p.via).toBe('alphabot')
      expect(p.relayed).toBe(true)
    }
  })

  test('no token + admin set + NO token in the fleet → drop LOUDLY (fleet has no alarm)', () => {
    const p = resolveNotify(ctx({ telegramBotToken: undefined, operatorChatId: '123' }))
    expect(p.kind).toBe('drop')
    if (p.kind === 'drop') expect(p.reason).toContain('NO operator alarm')
  })

  test('no token + NO admin → none (nothing configured to reach)', () => {
    const p = resolveNotify(ctx({ telegramBotToken: undefined, operatorChatId: undefined }))
    expect(p.kind).toBe('none')
  })

  test("a bot with its OWN token isn't relayed", async () => {
    const p = resolveNotify(ctx({ botName: 'alphabot', telegramBotToken: 'OWN', operatorChatId: '123' }))
    expect(p.kind).toBe('telegram')
    if (p.kind === 'telegram') {
      expect(p.relayed).toBe(false)
      expect(p.token).toBe('OWN')
    }
  })
})
