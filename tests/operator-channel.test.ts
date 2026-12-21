// The OPERATOR CHANNEL — framework/status notifications go to the admin ONLY,
// direct from the harness, destination from config and NEVER from an inbound
// message, and an unset/misconfigured admin FAILS LOUD and sends nothing (no
// group fallback). These tests pin every one of those guarantees.
import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveOperator, isDirectChatId } from '../src/lib/core/operator.ts'
import { globalConfigPath, loadGlobalConfig } from '../src/lib/core/global-config.ts'
import { notifyTarget } from '../src/owner/channel.ts'
import type { BotContext } from '../src/agents/config.ts'
import { mkdtemp } from './tmp'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-op-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})
const writeGlobal = (kv: string) => writeFile(globalConfigPath(home), kv)

describe('isDirectChatId', () => {
  test('a positive numeric id is a DM; a group (negative) id is not', () => {
    expect(isDirectChatId('123456789')).toBe(true)
    expect(isDirectChatId('-1001234567890')).toBe(false) // group/supergroup
    expect(isDirectChatId('')).toBe(false)
    expect(isDirectChatId(undefined)).toBe(false)
    expect(isDirectChatId('@someuser')).toBe(false) // usernames are mutable — not an id
  })
})

describe('resolveOperator — harness-global admin resolution', () => {
  test('global config supplies the admin for EVERY bot with zero per-bot config', async () => {
    await writeGlobal('TELEGRAM_ADMIN_CHAT_ID=777000111\n')
    const r = resolveOperator({}, home) // a bot with nothing in its own .env
    expect(r.chatId).toBe('777000111')
    expect(r.source).toBe('global')
  })

  test('per-bot override wins over global', async () => {
    await writeGlobal('TELEGRAM_ADMIN_CHAT_ID=777000111\n')
    const r = resolveOperator({ TELEGRAM_ADMIN_CHAT_ID: '999' }, home)
    expect(r.chatId).toBe('999')
    expect(r.source).toBe('per-bot')
  })

  test('legacy TELEGRAM_CHAT_ID (DM) is a deprecated bridge when no admin id is set', async () => {
    const r = resolveOperator({ TELEGRAM_CHAT_ID: '555000222' }, home)
    expect(r.chatId).toBe('555000222')
    expect(r.source).toBe('legacy')
  })

  test('a GROUP id anywhere is REFUSED — never leak infra to a group', async () => {
    const r = resolveOperator({ TELEGRAM_ADMIN_CHAT_ID: '-1001234567890' }, home)
    expect(r.chatId).toBeUndefined()
    expect(r.problem).toContain('group')
    // even a legacy group chat id is refused rather than used
    const legacyGroup = resolveOperator({ TELEGRAM_CHAT_ID: '-100999' }, home)
    expect(legacyGroup.chatId).toBeUndefined()
    expect(legacyGroup.problem).toContain('group')
  })

  test('unset everywhere → a problem, never a silent empty', async () => {
    const r = resolveOperator({}, home)
    expect(r.chatId).toBeUndefined()
    expect(r.problem).toContain('TELEGRAM_ADMIN_CHAT_ID')
  })

  test('never consults an inbound/conversation chat — only config keys', async () => {
    // resolveOperator takes only the bot .env record + home; there is no channel
    // to pass an inbound chat id through. A record carrying an unrelated chat
    // field is ignored.
    const r = resolveOperator({ SOME_INBOUND_CHAT: '-100somegroup' } as Record<string, string>, home)
    expect(r.chatId).toBeUndefined()
  })

  test('malformed global config does not throw', async () => {
    await writeGlobal('not=an=env\x00bad')
    expect(() => loadGlobalConfig(home)).not.toThrow()
  })
})

const ctxWith = (over: Partial<BotContext>): BotContext =>
  ({ seeyouraiHome: home, raw: {}, logFile: join(home, 'log'), ...over }) as BotContext

describe('notifyTarget — framework routing (admin only, fail loud)', () => {
  test('token + operator id → telegram to the ADMIN id, from config', () => {
    const t = notifyTarget(ctxWith({ telegramBotToken: 'tok', operatorChatId: '123' }))
    expect(t).toEqual({ kind: 'telegram', token: 'tok', chatId: '123' })
  })

  test('token but NO operator id → drop + loud reason, NEVER a fallback chat', () => {
    const t = notifyTarget(ctxWith({ telegramBotToken: 'tok', operatorChatId: undefined, raw: {} }))
    expect(t.kind).toBe('drop')
    if (t.kind === 'drop') expect(t.reason).toContain('TELEGRAM_ADMIN_CHAT_ID')
  })

  test('no telegram transport at all → none (a non-telegram bot is silent, not an error)', () => {
    const t = notifyTarget(ctxWith({ telegramBotToken: undefined }))
    expect(t.kind).toBe('none')
  })

  test('explicit external NOTIFY_CMD wins and owns its own routing', () => {
    const t = notifyTarget(ctxWith({ notifyCmd: '/usr/local/bin/mynotify', telegramBotToken: 'tok', operatorChatId: '123' }))
    expect(t).toEqual({ kind: 'external', cmd: '/usr/local/bin/mynotify' })
  })

  test('the telegram destination is the operator id, not any other chat the ctx carries', () => {
    // telegramChatId (the plugin/legacy conversation field) is deliberately NOT
    // consulted — only operatorChatId routes framework alerts.
    const t = notifyTarget(ctxWith({ telegramBotToken: 'tok', operatorChatId: '111', telegramChatId: '-100group' }))
    expect(t.kind === 'telegram' && t.chatId).toBe('111')
  })
})
