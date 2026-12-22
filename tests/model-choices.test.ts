// The model chooser for every tool in a bot's Settings: one route shape (GET ?choices=1, POST
// {model}), the flag rewritten in BOT_CMD for Claude Code (--model) and Grok Build (-m), "System
// default" taking it out, full access only. No model is called and no real home is read.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { createGrokModelCache, parseGrokModels, withGrokModel } from '../src/harness/grok/models.ts'
import { MODELS_EVERY_MS, withModelFlag } from '../src/harness/shared/model-choices.ts'
import { GROK_STATE } from '../src/harness/grok/program.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-models-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const GROK_LISTED = 'You are not authenticated.\n\nDefault model: grok-9.1\n\nAvailable models:\n  * grok-9.1 (default)\n  - grok-9.0\n'

describe('BOT_CMD rewrite', () => {
  test('--model: set, replaced, quoted when it is a glob, and taken out for System default', () => {
    expect(withModelFlag('claude --dangerously-skip-permissions', '--model', 'opus')).toBe('claude --model opus --dangerously-skip-permissions')
    expect(withModelFlag('claude --model opus --x', '--model', 'sonnet')).toBe('claude --model sonnet --x')
    expect(withModelFlag('claude --model opus --x', '--model', 'opus[1m]')).toBe("claude --model 'opus[1m]' --x")
    expect(withModelFlag("claude --model='opus[1m]' --x", '--model', '')).toBe('claude --x')
    expect(withModelFlag('claude --effort high', '--model', '')).toBe('claude --effort high')
    expect(() => withModelFlag('claude', '--model', 'x; rm -rf /')).toThrow()
  })
  test('-m: set, replaces either spelling, and is taken out for System default', () => {
    expect(withGrokModel('grok --always-approve', 'grok-9.0')).toBe('grok -m grok-9.0 --always-approve')
    expect(withGrokModel('grok -m grok-9.1 --x', 'grok-9.0')).toBe('grok -m grok-9.0 --x')
    expect(withGrokModel('grok --model grok-9.1 --x', 'grok-9.0')).toBe('grok -m grok-9.0 --x')
    expect(withGrokModel('grok -m grok-9.1 --x', '')).toBe('grok --x')
    expect(() => withGrokModel('grok', '$(id)')).toThrow()
  })
})

describe('grok models', () => {
  test('reads the list, default marked, with or without the sign-in line', () => {
    expect(parseGrokModels(GROK_LISTED)).toEqual([{ id: 'grok-9.1', label: 'grok-9.1 (default)' }, { id: 'grok-9.0', label: 'grok-9.0' }])
    expect(parseGrokModels('Error: network down')).toEqual([])
  })
  test('kept for a minute; a failure keeps the last list and says why', async () => {
    let now = 0
    let runs = 0
    let fail = false
    const cache = createGrokModelCache(async () => { runs++; if (fail) throw new Error('Grok Build is not signed in on this computer'); return GROK_LISTED }, () => now)
    expect((await cache.get(false)).models.length).toBe(2)
    await cache.get(true)
    expect(runs).toBe(1)
    now = MODELS_EVERY_MS
    fail = true
    const after = await cache.get(true)
    expect([runs, after.models.length, after.error]).toEqual([2, 2, 'Grok Build is not signed in on this computer'])
  })
})

describe('GET and POST /api/bot/<name>/model', () => {
  const call = async (bot: string, init: RequestInit & { q?: string } = {}, access?: 'full' | 'login', fail = false) => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/model${init.q ?? ''}`)
    const grokModels = createGrokModelCache(async () => { if (fail) throw new Error('Grok Build is not signed in on this computer'); return GROK_LISTED })
    const r = await insightRoutes(new Request(url.href, init), url, access ? { access } : {}, { botsDir: join(dir, 'bots'), seeyouraiHome: dir, hasSession: async () => false, remote: {} as never, grokModels })
    return { status: r!.status, body: await r!.json() as Record<string, any> }
  }
  const post = (bot: string, model: string, access?: 'full' | 'login') => call(bot, { method: 'POST', body: JSON.stringify({ model }), headers: { 'content-type': 'application/json' } }, access)
  const bot = (name: string, env: string) => {
    mkdirSync(join(dir, name, '.watchdog'), { recursive: true })
    mkdirSync(join(dir, 'bots'), { recursive: true })
    writeFileSync(join(dir, 'bots', `${name}.env`), `BOT_DIR=${join(dir, name)}\n${env}`)
  }
  const botCmd = (name: string) => parseEnvFile(readFileSync(join(dir, 'bots', `${name}.env`), 'utf8')).BOT_CMD

  test('Claude Code: lists its aliases when asked; POST sets --model; System default removes it; full access only', async () => {
    bot('helperbot', 'BOT_CMD="claude --effort high --dangerously-skip-permissions"\n')
    const plain = await call('helperbot')
    expect(plain.body.choices).toBeUndefined()
    const asked = await call('helperbot', { q: '?choices=1' })
    expect(asked.body.choices.models.map((m: { id: string }) => m.id)).toContain('opus')
    expect((await post('helperbot', 'opus', 'login')).status).toBe(403)
    expect((await post('helperbot', 'bad; id')).status).toBe(400)
    const ok = await post('helperbot', 'opus')
    expect(ok.body).toMatchObject({ ok: true, configured: 'opus', restart: true })
    expect(botCmd('helperbot')).toBe('claude --model opus --effort high --dangerously-skip-permissions')
    expect((await post('helperbot', 'opus[1m]')).body.configured).toBe('opus[1m]')
    expect(botCmd('helperbot')).toBe("claude --model 'opus[1m]' --effort high --dangerously-skip-permissions")
    const none = await post('helperbot', '')
    expect(none.body).toMatchObject({ ok: true, configured: null })
    expect(botCmd('helperbot')).toBe('claude --effort high --dangerously-skip-permissions')
  })

  needs('listen').test('a bot on Ollama: lists the models installed in its Ollama; POST sets BOT_PROVIDER_MODEL, not BOT_CMD; full access only', async () => {
    const tags = { models: [{ name: 'demo-model:8b', size: 4_700_000_000 }, { name: 'demo-tiny:latest' }, { name: 'bad name' }] }
    let hits = 0
    const ollama = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { hits++; return Response.json(tags) } })
    try {
      bot('gardenbot', `BOT_PROVIDER=ollama\nBOT_PROVIDER_URL=http://127.0.0.1:${ollama.port}\nBOT_PROVIDER_MODEL=demo-tiny:latest\nBOT_CMD="claude --x"\n`)
      const plain = await call('gardenbot')
      expect(plain.body).toMatchObject({ provider: true, configured: 'demo-tiny:latest' })
      expect(plain.body.choices).toBeUndefined()
      expect(hits).toBe(0)
      const asked = await call('gardenbot', { q: '?choices=1' })
      expect(asked.body.choices.models).toEqual([{ id: 'demo-model:8b', label: 'demo-model:8b (4.7 GB)' }, { id: 'demo-tiny:latest', label: 'demo-tiny:latest' }])
      await call('gardenbot', { q: '?choices=1&refresh=1' })
      expect(hits).toBe(1) // kept for a minute
      expect((await post('gardenbot', 'demo-model:8b', 'login')).status).toBe(403)
      expect((await post('gardenbot', '')).status).toBe(400)
      expect((await post('gardenbot', 'two words')).status).toBe(400)
      const ok = await post('gardenbot', 'demo-model:8b')
      expect(ok.body).toMatchObject({ ok: true, configured: 'demo-model:8b', restart: true })
      const env = parseEnvFile(readFileSync(join(dir, 'bots', 'gardenbot.env'), 'utf8'))
      expect([env.BOT_PROVIDER_MODEL, env.BOT_CMD]).toEqual(['demo-model:8b', 'claude --x'])
      expect((await call('gardenbot')).body.configured).toBe('demo-model:8b')
    } finally {
      await ollama.stop(true)
    }
  })

  needs('listen').test('a bot on Ollama: when Ollama does not answer, the error comes back and the model stays', async () => {
    const dead = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('x') })
    const port = dead.port
    await dead.stop(true)
    bot('gardenbot', `BOT_PROVIDER=ollama\nBOT_PROVIDER_URL=http://127.0.0.1:${port}\nBOT_PROVIDER_MODEL=demo-model:8b\n`)
    const r = await call('gardenbot', { q: '?choices=1' })
    expect(r.body.choices.models).toEqual([])
    expect(r.body.choices.error).toContain(`Ollama is not running at http://127.0.0.1:${port}`)
    expect(r.body.configured).toBe('demo-model:8b')
  })

  test('Grok Build: lists `grok models` when asked; POST sets -m; System default removes it; full access only', async () => {
    bot('scoutbot', 'BOT_HARNESS=grok\n')
    writeFileSync(join(dir, 'scoutbot', '.watchdog', GROK_STATE), JSON.stringify({ state: 'idle', at: Date.UTC(2026, 0, 2), model: 'grok-9.1' }))
    const plain = await call('scoutbot')
    expect(plain.body).toMatchObject({ harness: 'grok', observed: { model: 'grok-9.1' }, configured: null })
    expect(plain.body.choices).toBeUndefined()
    const asked = await call('scoutbot', { q: '?choices=1&refresh=1' })
    expect(asked.body.choices.models.map((m: { id: string }) => m.id)).toEqual(['grok-9.1', 'grok-9.0'])
    expect((await post('scoutbot', 'grok-9.0', 'login')).status).toBe(403)
    expect((await post('scoutbot', '$(id)')).status).toBe(400)
    const ok = await post('scoutbot', 'grok-9.0')
    expect(ok.body).toMatchObject({ ok: true, configured: 'grok-9.0', restart: true })
    expect(botCmd('scoutbot')).toMatch(/^grok .*-m grok-9\.0|^grok -m grok-9\.0/)
    expect((await call('scoutbot')).body.configured).toBe('grok-9.0')
    await post('scoutbot', '')
    expect(botCmd('scoutbot')).not.toMatch(/(^|\s)-m\s/)
    expect((await call('scoutbot')).body.configured).toBeNull()
  })

  test('Grok Build: when `grok models` fails, the error text comes back and the bot keeps System default', async () => {
    bot('scoutbot', 'BOT_HARNESS=grok\n')
    const r = await call('scoutbot', { q: '?choices=1' }, undefined, true)
    expect(r.body.choices).toMatchObject({ models: [], error: 'Grok Build is not signed in on this computer' })
    expect(r.body.configured).toBeNull()
  })
})
