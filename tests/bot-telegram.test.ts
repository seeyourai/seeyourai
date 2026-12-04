// The Telegram section's rules (commands/bot-telegram.ts) and its one call to Telegram
// (lib/channels/telegram-bot-api.ts). Telegram is never reached: every fetch is the test's.

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { approvedSays, botsSharingToken, installTelegramPlugin, LOCAL_MODEL_REFUSAL, readTelegramState, runsLocalModel, setTelegramEnabled, type TelegramDeps } from '../src/commands/bot-telegram.ts'
import { botEnvPath } from '../src/lib/bot/bot-roster.ts'
import { telegramGetMe, type FetchLike } from '../src/lib/channels/telegram-bot-api.ts'

const TOKEN = '123456789:AAHsecretSECRETsecret_-x'

/** Never the real ~/.claude, ps or claude. */
const NO_MACHINE: TelegramDeps = {
  plugins: async () => () => 'installed',
  observe: async () => ({ running: false, health: 'not-connected', detail: 'bot not running' }),
  claude: async () => null,
  run: async () => { throw new Error('nothing runs in this test') },
}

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
    await expect(setTelegramEnabled(p, true, NO_MACHINE)).rejects.toMatchObject({ message: LOCAL_MODEL_REFUSAL, status: 409 })
    expect(readFileSync(file, 'utf8')).toContain("BOT_CMD='claude --model qwen'")
    // Off is still allowed, and here changes nothing.
    expect(await setTelegramEnabled(p, false, NO_MACHINE)).toEqual({ changed: false })
  })
  test('reads as off even when BOT_CMD still loads it: the launch leaves it out', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'tg-local-'))
    writeFileSync(botEnvPath(botsDir, 'pip'), `BOT_PROVIDER=ollama\nTELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude --channels plugin:telegram@claude-plugins-official'\n`)
    const st = await readTelegramState({ seeyouraiHome: botsDir, botsDir, bot: 'pip' }, NO_MACHINE)
    expect(st).toMatchObject({ enabled: false, localModel: true, hasToken: true })
  })
})

describe('the Telegram plugin', () => {
  test('install: no claude on the PATH says how to get it, and runs nothing', async () => {
    let ran = 0
    const r = await installTelegramPlugin({ ...NO_MACHINE, plugins: async () => () => 'missing', claude: async () => null, run: async () => { ran++; return { code: 0, stdout: '', stderr: '' } } })
    expect(r.ok).toBe(false)
    expect(ran).toBe(0)
  })
  test('install: already installed runs nothing', async () => {
    const r = await installTelegramPlugin({ ...NO_MACHINE, claude: async () => '/bin/fake-claude' })
    expect(r).toMatchObject({ ok: true })
  })
  test('two presses at once share one install', async () => {
    let ran = 0
    let finish = () => {}
    const d: TelegramDeps = { ...NO_MACHINE, plugins: async () => () => 'missing', claude: async () => '/bin/fake-claude',
      run: () => { ran++; return new Promise(r => { finish = () => r({ code: 0, stdout: 'ok', stderr: '' }) }) } }
    const a = installTelegramPlugin(d)
    const b = installTelegramPlugin(d)
    for (let i = 0; i < 20 && ran === 0; i++) await Promise.resolve()
    finish()
    expect(await a).toEqual(await b)
    expect(ran).toBe(1)
  })
  test('on is refused while the plugin is missing, after the token check; nothing is written', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'tg-plugin-'))
    const file = botEnvPath(botsDir, 'pip')
    writeFileSync(file, "BOT_CMD='claude'\n")
    const p = { seeyouraiHome: botsDir, botsDir, bot: 'pip' }
    const missing = { ...NO_MACHINE, plugins: async () => () => 'missing' as const }
    await expect(setTelegramEnabled(p, true, missing)).rejects.toMatchObject({ status: 400 }) // no token yet: that comes first
    writeFileSync(file, `TELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude'\n`)
    await expect(setTelegramEnabled(p, true, missing)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('claude plugin install telegram@claude-plugins-official --scope user') })
    expect(readFileSync(file, 'utf8')).toContain("BOT_CMD='claude'\n")
    expect(await setTelegramEnabled(p, true, NO_MACHINE)).toEqual({ changed: true })
  })
})

describe('approvedSays', () => {
  test('says when TELEGRAM_CHAT_ID was filled, and whether alerts really go there', () => {
    expect(approvedSays({ senderId: '111', chatIdSet: null, alerts: {} })).toBe('Approved 111: they can message the bot now, and the bot tells them so in Telegram.')
    expect(approvedSays({ senderId: '111', chatIdSet: '111', alerts: { to: '111', via: 'legacy' } })).toContain('alerts and its back-online message go there from its next restart')
    expect(approvedSays({ senderId: '111', chatIdSet: '111', alerts: { to: '999', via: 'global' } })).toContain('alerts still go to 999 (TELEGRAM_ADMIN_CHAT_ID comes first)')
  })
})
