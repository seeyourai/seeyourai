// The Telegram section's rules (commands/bot-telegram.ts) and its one call to Telegram
// (lib/channels/telegram-bot-api.ts). Telegram is never reached: every fetch is the test's.

import { describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botsSharingToken, LOCAL_MODEL_REFUSAL, readTelegramState, runsLocalModel, setTelegramEnabled } from '../src/commands/bot-telegram.ts'
import { botEnvPath } from '../src/lib/bot/bot-roster.ts'
import { telegramGetMe, type FetchLike } from '../src/lib/channels/telegram-bot-api.ts'
import { mkdtempSync } from './tmp'

const TOKEN = '123456789:AAHsecretSECRETsecret_-x'

describe('botsSharingToken', () => {
  const bots: { name: string; env: Record<string, string> }[] = [
    { name: 'me', env: { TELEGRAM_BOT_TOKEN: TOKEN } },
    { name: 'twin', env: { TELEGRAM_BOT_TOKEN: ` ${TOKEN} ` } },
    { name: 'other', env: { TELEGRAM_BOT_TOKEN: '987:zzz' } },
    { name: 'none', env: {} },
    { name: 'blank', env: { TELEGRAM_BOT_TOKEN: '' } },
  ]
  test('names the other bots with the same token, never itself', () => {
    expect(botsSharingToken(bots, 'me', TOKEN)).toEqual(['twin'])
    expect(botsSharingToken(bots, 'other', '987:zzz')).toEqual([])
  })
  test('an empty token is shared with nobody', () => {
    expect(botsSharingToken(bots, 'none', '')).toEqual([])
    expect(botsSharingToken(bots, 'none', '  ')).toEqual([])
  })
})

describe('telegramGetMe', () => {
  const asked: string[] = []
  const answer = (status: number, body: unknown): FetchLike => async url => {
    asked.push(url)
    return new Response(JSON.stringify(body), { status })
  }

  test('asks getMe, and only getMe', async () => {
    asked.length = 0
    expect(await telegramGetMe(TOKEN, { fetch: answer(200, { ok: true, result: { username: 'pip_bot' } }) })).toEqual({ ok: true, username: 'pip_bot' })
    expect(asked).toEqual([`https://api.telegram.org/bot${TOKEN}/getMe`])
  })

  test('a token Telegram does not know', async () => {
    const r = await telegramGetMe(TOKEN, { fetch: answer(401, { ok: false, error_code: 401, description: 'Unauthorized' }) })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('does not know this token')
  })

  test('a failure never repeats the token', async () => {
    const boom: FetchLike = async url => { throw new Error(`connect failed for ${url}`) }
    const r = await telegramGetMe(TOKEN, { fetch: boom })
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain(TOKEN)
    expect(JSON.stringify(r)).not.toContain('AAHsecret')
  })

  test('what is not a token is not sent', async () => {
    asked.length = 0
    for (const t of ['', 'hello', '@pip_bot', '123:abc def']) expect((await telegramGetMe(t, { fetch: answer(200, {}) })).ok).toBe(false)
    expect(asked).toEqual([])
  })
})

describe('server:telegram counts as Telegram on', () => {
  test('reads as on; on leaves it alone; off takes it out', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'tg-own-'))
    const file = botEnvPath(botsDir, 'pip')
    writeFileSync(file, `TELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude --dangerously-load-development-channels server:mail server:telegram'\n`)
    const p = { seeyouraiHome: botsDir, botsDir, bot: 'pip' }
    expect((await readTelegramState(p)).enabled).toBe(true)
    expect(await setTelegramEnabled(p, true)).toEqual({ changed: false })
    expect(await setTelegramEnabled(p, false)).toEqual({ changed: true })
    expect(readFileSync(file, 'utf8')).not.toContain('telegram')
    expect((await readTelegramState(p)).enabled).toBe(false)
  })
})

describe('a bot on a local model', () => {
  test('BOT_PROVIDER set means a local model', () => {
    expect(runsLocalModel({ BOT_PROVIDER: 'ollama' })).toBe(true)
    expect(runsLocalModel({ BOT_PROVIDER: ' ' })).toBe(false)
    expect(runsLocalModel({})).toBe(false)
  })
  test('Telegram is refused, since Claude Code turns channel plugins off there', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'tg-local-'))
    const file = botEnvPath(botsDir, 'pip')
    writeFileSync(file, `BOT_PROVIDER=ollama\nTELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude --model qwen'\n`)
    const p = { seeyouraiHome: botsDir, botsDir, bot: 'pip' }
    await expect(setTelegramEnabled(p, true)).rejects.toMatchObject({ message: LOCAL_MODEL_REFUSAL, status: 409 })
    expect(readFileSync(file, 'utf8')).toContain("BOT_CMD='claude --model qwen'")
    // Off is still allowed, and here changes nothing.
    expect(await setTelegramEnabled(p, false)).toEqual({ changed: false })
  })
  test('reads as off even when BOT_CMD still loads it: the launch leaves it out', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'tg-local-'))
    writeFileSync(botEnvPath(botsDir, 'pip'), `BOT_PROVIDER=ollama\nTELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude --channels plugin:telegram@claude-plugins-official'\n`)
    const st = await readTelegramState({ seeyouraiHome: botsDir, botsDir, bot: 'pip' })
    expect(st).toMatchObject({ enabled: false, localModel: true, hasToken: true })
  })
})
