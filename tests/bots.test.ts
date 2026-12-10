// Unit tests for the bot-registry module. Pure helpers are tested directly;
// IO commands run against a throwaway botsDir under a temp dir.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFile, readdir, readlink, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addBot,
  configGet,
  configList,
  configSet,
  configUnset,
  isSecretKey,
  listBots,
  removeBot,
  renderBotEnvScaffold,
  renderConfigList,
} from '../src/commands/bots.ts'
import { aliasBot, removeAlias, renderAliasWrapper } from '../src/commands/bot-shortcut.ts'
import { mkdtemp } from './tmp'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { idleClear } from '../src/commands/idle-clear.ts'
import type { BotContext } from '../src/lib/bot/config.ts'

describe('pure helpers', () => {
  test('isSecretKey flags token/secret/password/apikey/_KEY', () => {
    for (const k of ['TELEGRAM_BOT_TOKEN', 'MY_SECRET', 'DB_PASSWORD', 'OPENAI_APIKEY', 'FOO_KEY']) {
      expect(isSecretKey(k)).toBe(true)
    }
    for (const k of ['BOT_DIR', 'TMUX_SESSION', 'BOT_REPO', 'KEYCHAIN']) {
      expect(isSecretKey(k)).toBe(false)
    }
  })

  test('renderConfigList masks secret values unless reveal', () => {
    const env = 'BOT_REPO=url\nTELEGRAM_BOT_TOKEN=abc123\n# a comment\nEMPTY_TOKEN=\n'
    const masked = renderConfigList(env)
    expect(masked).toContain('BOT_REPO=url')
    expect(masked).toContain('TELEGRAM_BOT_TOKEN=••••• (use --reveal)')
    expect(masked).toContain('# a comment')
    // an empty secret value is left as-is (nothing to hide)
    expect(masked).toContain('EMPTY_TOKEN=')

    const revealed = renderConfigList(env, { reveal: true })
    expect(revealed).toContain('TELEGRAM_BOT_TOKEN=abc123')
  })

  test('renderBotEnvScaffold reflects options and is a valid declaration', () => {
    const withRepo = renderBotEnvScaffold('demo', { repo: 'git@x:y.git' })
    expect(withRepo).toContain("declaration for 'demo'")
    expect(withRepo).toContain('BOT_REPO=git@x:y.git')
    expect(withRepo).toContain('TMUX_SESSION=demo')
    // no --dir given => the default BOT_DIR line is commented out
    expect(withRepo).toContain('# BOT_DIR=   (unset: the clone, checkouts/demo')

    const withDir = renderBotEnvScaffold('demo', { dir: '/srv/demo' })
    expect(withDir).toContain('BOT_DIR=/srv/demo')
    expect(withDir).not.toContain('# BOT_DIR=~')
  })

  test('renderAliasWrapper runs `run <name>` and forwards args', () => {
    const w = renderAliasWrapper(['/bin/bun', '/abs/cli.ts'], 'demo')
    expect(w.startsWith('#!/bin/sh')).toBe(true)
    expect(w).toContain("exec '/bin/bun' '/abs/cli.ts' run 'demo' \"$@\"")
  })
})

describe('registry IO', () => {
  let botsDir: string
  let home: string

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'syai-reg-'))
    botsDir = join(home, 'bots')
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  const neverRunning = async () => false

  test('add → list → remove round-trip', async () => {
    expect(await listBots(botsDir, home, neverRunning)).toEqual([])

    const f = await addBot(botsDir, 'demo', { repo: 'u' })
    expect(f).toBe(join(botsDir, 'demo.env'))
    // 0600 perms, secrets-safe
    expect((await stat(f)).mode & 0o777).toBe(0o600)

    const entries = await listBots(botsDir, home, neverRunning)
    expect(entries).toEqual([{ name: 'demo', status: 'stopped', dir: join(home, 'checkouts', 'demo') }])

    await removeBot(botsDir, 'demo')
    expect(await listBots(botsDir, home, neverRunning)).toEqual([])
  })

  test('a new agent gets IDLE_CLEAR_MINUTES=30; one declared earlier without it stays off', async () => {
    const f = await addBot(botsDir, 'demo')
    expect(parseEnvFile(await Bun.file(f).text()).IDLE_CLEAR_MINUTES).toBe('30')
    // An agent made before this default has no such line, and nothing adds one.
    const old = join(botsDir, 'oldbot.env')
    await Bun.write(old, 'BOT_ID=bot_x\nTMUX_SESSION=oldbot\n')
    const ctx = { raw: parseEnvFile(await Bun.file(old).text()), tmuxSession: 'oldbot' } as unknown as BotContext
    expect(ctx.raw.IDLE_CLEAR_MINUTES).toBeUndefined()
    expect(await idleClear(ctx, async () => {}, Date.now())).toEqual({ clear: false, reason: 'disabled' })
    expect(await Bun.file(old).text()).toBe('BOT_ID=bot_x\nTMUX_SESSION=oldbot\n')
  })

  test('add refuses to clobber an existing declaration', async () => {
    await addBot(botsDir, 'demo')
    await expect(addBot(botsDir, 'demo')).rejects.toThrow(/already exists/)
  })

  test('remove of a missing bot throws', async () => {
    await expect(removeBot(botsDir, 'ghost')).rejects.toThrow(/no such agent/)
  })

  test('list reports RUNNING via the injected probe and honors TMUX_SESSION/BOT_DIR', async () => {
    await addBot(botsDir, 'demo', { dir: '/srv/demo' })
    await configSet(botsDir, 'demo', 'TMUX_SESSION', 'custom-sess')
    const probe = async (session: string) => session === 'custom-sess'
    const entries = await listBots(botsDir, home, probe)
    expect(entries).toEqual([{ name: 'demo', status: 'RUNNING', dir: '/srv/demo' }])
  })

  test('config set/get/unset round-trip', async () => {
    await addBot(botsDir, 'demo', { repo: 'u' })
    expect(await configGet(botsDir, 'demo', 'BOT_REPO')).toBe('u')

    await configSet(botsDir, 'demo', 'TELEGRAM_CHAT_ID', '12345')
    expect(await configGet(botsDir, 'demo', 'TELEGRAM_CHAT_ID')).toBe('12345')

    await configUnset(botsDir, 'demo', 'TELEGRAM_CHAT_ID')
    expect(await configGet(botsDir, 'demo', 'TELEGRAM_CHAT_ID')).toBe('')
  })

  test('config set on a brand-new bot creates the file', async () => {
    await configSet(botsDir, 'fresh', 'BOT_CMD', 'claude')
    const text = await readFile(join(botsDir, 'fresh.env'), 'utf8')
    expect(text).toContain('BOT_CMD=claude')
    expect(text).toContain("declaration for 'fresh'")
  })

  test('config list masks secrets and prefixes the file path header', async () => {
    await addBot(botsDir, 'demo')
    await configSet(botsDir, 'demo', 'TELEGRAM_BOT_TOKEN', 'sekret')
    const masked = await configList(botsDir, 'demo')
    expect(masked).toContain(`# ${join(botsDir, 'demo.env')}`)
    expect(masked).toContain('TELEGRAM_BOT_TOKEN=••••• (use --reveal)')
    expect(await configList(botsDir, 'demo', { reveal: true })).toContain('TELEGRAM_BOT_TOKEN=sekret')
  })

  test('aliasBot writes an executable wrapper that calls run <name>', async () => {
    const bindir = join(home, 'bin')
    const link = await aliasBot(['/bin/bun', '/abs/cli.ts'], bindir, 'demo')
    expect(link).toBe(join(bindir, 'demo'))
    expect((await stat(link)).mode & 0o111).not.toBe(0) // executable bit set
    const body = await readFile(link, 'utf8')
    expect(body).toContain("run 'demo'")
  })

  test('aliasBot replaces only a shortcut of ours', async () => {
    const bindir = join(home, 'bin')
    await aliasBot(['/old'], bindir, 'demo')
    await aliasBot(['/new'], bindir, 'demo') // its own: replaced
    expect(await readFile(join(bindir, 'demo'), 'utf8')).toContain('/new')
    await symlink('/opt/checkout/bin/seeyourai', join(bindir, 'linked')) // what older versions made
    await aliasBot(['/new'], bindir, 'linked')
    expect(await readFile(join(bindir, 'linked'), 'utf8')).toContain('/new')

    await Bun.write(join(bindir, 'claude'), '#!/bin/sh\necho mine\n')
    await symlink('/opt/other/bin/tool', join(bindir, 'tool'))
    await symlink('/opt/checkout/bin/seeyourai', join(bindir, 'seeyourai'))
    for (const name of ['claude', 'tool', 'seeyourai', '../claude', '-x', '']) {
      await expect(aliasBot(['/new'], bindir, name)).rejects.toThrow(/left alone|not an agent name|own command/)
    }
    expect(await readFile(join(bindir, 'claude'), 'utf8')).toContain('mine')
    expect(await readlink(join(bindir, 'tool'))).toBe('/opt/other/bin/tool')
    expect(await readlink(join(bindir, 'seeyourai'))).toBe('/opt/checkout/bin/seeyourai')
  })

  test('addBot refuses what is not a bot name', async () => {
    for (const name of ['../x', 'a b', 'a.b', '-x', 'seeyourai']) await expect(addBot(botsDir, name)).rejects.toThrow()
    expect(await readdir(botsDir).catch(() => [])).toEqual([])
  })

  test('removeAlias removes the shortcut it made, and nothing else of that name', async () => {
    const bindir = join(home, 'bin')
    const link = await aliasBot(['/bin/bun', '/abs/cli.ts'], bindir, 'demo')
    expect(await removeAlias(bindir, 'demo')).toBe(link)
    expect(await removeAlias(bindir, 'demo')).toBeNull()
    await Bun.write(join(bindir, 'demo'), '#!/bin/sh\necho mine\n')
    expect(await removeAlias(bindir, 'demo')).toBeNull()
    expect(await Bun.file(join(bindir, 'demo')).exists()).toBe(true)
  })
})
