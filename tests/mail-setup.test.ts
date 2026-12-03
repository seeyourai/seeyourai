// End-to-end (real fs, temp dirs) proof that `mail setup` turns a deaf bot
// into a channel: writes .mcp.json, adds the flag to its .env, and is a no-op the
// second time. Never touches a live bot. install:false so we don't shell out to
// bun in the test — the deps check is exercised as "missing → reported".
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mailSetup } from '../src/commands/mail-setup.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'

let home: string, botsDir: string, botDir: string, harnessDir: string
const BOT = 'fixture-bot'

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-prov-'))
  botsDir = join(home, 'bots')
  botDir = join(home, 'brain')
  harnessDir = join(home, 'harness')
  await mkdir(botsDir, { recursive: true })
  await mkdir(botDir, { recursive: true })
  await mkdir(join(harnessDir, 'channels', 'mail', 'node_modules'), { recursive: true }) // pretend deps present
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const writeEnv = (cmd: string) =>
  writeFile(join(botsDir, `${BOT}.env`), `BOT_DIR=${botDir}\nSEEYOURAI_DIR=${harnessDir}\nBOT_CMD='${cmd}'\n`)

describe('mailSetup — turns a deaf bot into a channel', () => {
  test('adds .mcp.json + the channel flag, flags a restart', async () => {
    await writeEnv('claude --dangerously-skip-permissions --remote-control')
    const r = await mailSetup(botsDir, BOT, harnessDir, { install: false })

    expect(r.mcpChanged).toBe(true)
    expect(r.cmdChanged).toBe(true)
    expect(r.needsRestart).toBe(true)

    // .mcp.json now defines mail pointing at this harness
    const mcp = JSON.parse(await readFile(join(botDir, '.mcp.json'), 'utf8'))
    expect(mcp.mcpServers['mail'].args[0]).toBe(join(harnessDir, 'channels', 'mail', 'server.ts'))

    // .env BOT_CMD now loads the channel
    const env = parseEnvFile(await readFile(join(botsDir, `${BOT}.env`), 'utf8'))
    expect(env.BOT_CMD).toContain('--dangerously-load-development-channels server:mail')
  })

  test('second run is a clean no-op (idempotent)', async () => {
    await writeEnv('claude --dangerously-skip-permissions --remote-control')
    await mailSetup(botsDir, BOT, harnessDir, { install: false })
    const second = await mailSetup(botsDir, BOT, harnessDir, { install: false })
    expect(second.mcpChanged).toBe(false)
    expect(second.cmdChanged).toBe(false)
    expect(second.needsRestart).toBe(false)
  })

  test('preserves an existing OTHER server in the bot\'s .mcp.json', async () => {
    await writeEnv('claude --dangerously-load-development-channels server:web')
    await writeFile(join(botDir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'bun', args: ['/x/web.ts'] } } }))
    await mailSetup(botsDir, BOT, harnessDir, { install: false })
    const mcp = JSON.parse(await readFile(join(botDir, '.mcp.json'), 'utf8'))
    expect(mcp.mcpServers.web).toEqual({ command: 'bun', args: ['/x/web.ts'] }) // untouched
    expect(mcp.mcpServers['mail']).toBeDefined()
    // and the flag gained mail next to web
    const env = parseEnvFile(await readFile(join(botsDir, `${BOT}.env`), 'utf8'))
    expect(env.BOT_CMD).toContain('server:web server:mail')
  })

  test('reports missing deps rather than failing (deps live outside git)', async () => {
    await rm(join(harnessDir, 'channels', 'mail', 'node_modules'), { recursive: true, force: true })
    await writeEnv('claude')
    const r = await mailSetup(botsDir, BOT, harnessDir, { install: false })
    expect(r.depsPresent).toBe(false)
  })

  test('a bot whose folder does not exist is a clear error (can\'t place .mcp.json)', async () => {
    await writeFile(join(botsDir, `${BOT}.env`), `SEEYOURAI_DIR=${harnessDir}\nBOT_CMD='claude'\n`)
    await expect(mailSetup(botsDir, BOT, harnessDir, { install: false })).rejects.toThrow(/does not exist yet/)
  })
})
