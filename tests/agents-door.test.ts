// The front doors of src/agents (index.ts, names.ts, view.ts), on a made-up home in a temp folder.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addShortcut, assertNotDisabled, botRefs, configGet, configSet, configUnset, declaredBot, declaredNames, ENV_APP, ENV_EXTERNAL_ID, ENV_MARKER, isDisabled,
  managedElsewhere, notedShortcut, removeShortcut, renameBot, RenameError, resolveBotContext, resolveBotRef, RoleProtectedError, withBotLock,
} from '../src/agents/index.ts'
import { readBotNames, resolveBot } from '../src/agents/names.ts'
import { BOT_NAME_RE, checkDisplayName, labelOf, resolveBotFromList } from '../src/agents/view.ts'
import { mkdtempSync } from './tmp.ts'

function home(agents: Record<string, string>): string {
  const h = mkdtempSync('/tmp/agents-door-')
  mkdirSync(join(h, 'bots'))
  for (const [name, env] of Object.entries(agents)) writeFileSync(join(h, 'bots', `${name}.env`), env)
  return h
}

describe('index.ts', () => {
  test('the roster: declared agents by name, one by name, and the names alone', async () => {
    const h = home({ zed: `BOT_DIR=/demo/zed-brain\n`, alpha: 'TMUX_SESSION=alpha-s\n' })
    writeFileSync(join(h, 'bots', 'notes.txt'), 'not a declaration')
    expect((await botRefs({ seeyouraiHome: h, includeDeclared: true })).map(r => r.name)).toEqual(['alpha', 'zed'])
    const alpha = await resolveBotRef('alpha', { seeyouraiHome: h, includeDeclared: true })
    expect(alpha).toMatchObject({ name: 'alpha', session: 'alpha-s', dir: join(h, 'checkouts', 'alpha') })
    expect(await resolveBotRef('nobody', { seeyouraiHome: h, includeDeclared: true })).toBe(null)
    expect(declaredNames(join(h, 'bots'))).toEqual(['alpha', 'zed'])
    expect(declaredNames(join(h, 'none'))).toEqual([])
  })

  test('a declaration: read, null when missing, and one an app made is managed there', async () => {
    const h = home({ helperbot: 'BOT_CMD=claude\n', 'app-1234abcd': `${ENV_MARKER}=1\n${ENV_APP}=demo\n${ENV_EXTERNAL_ID}=0f8fad5b-d9cb-469f-a165-70867728950e\n` })
    const bot = await declaredBot(h, 'helperbot')
    expect(bot).toMatchObject({ name: 'helperbot', session: 'helperbot', botCmd: 'claude', provisioned: false })
    expect(managedElsewhere(bot!)).toBe(null)
    expect(await declaredBot(h, 'nobody')).toBe(null)
    expect(await declaredBot(h, '../helperbot')).toBe(null)
    const made = await declaredBot(h, 'app-1234abcd')
    expect(made?.provisioned).toBe(true)
    expect(managedElsewhere(made!)).toContain('provision remove --bot app-1234abcd')
  })

  test('a setting is written, read and taken out; a bad value and the role are refused, nothing written', async () => {
    const h = home({ helperbot: 'BOT_CMD=claude\n' })
    const botsDir = join(h, 'bots')
    await configSet(botsDir, 'helperbot', 'BOT_EMOJI', 'fox')
    expect(await configGet(botsDir, 'helperbot', 'BOT_EMOJI')).toBe('fox')
    await configUnset(botsDir, 'helperbot', 'BOT_EMOJI')
    expect(await configGet(botsDir, 'helperbot', 'BOT_EMOJI')).toBe('')
    const before = readFileSync(join(botsDir, 'helperbot.env'), 'utf8')
    await expect(configSet(botsDir, 'helperbot', 'CONTEXT_WINDOW_TOKENS', '5')).rejects.toThrow()
    await expect(configSet(botsDir, 'helperbot', 'BOT_ROLE', 'maintainer')).rejects.toBeInstanceOf(RoleProtectedError)
    expect(readFileSync(join(botsDir, 'helperbot.env'), 'utf8')).toBe(before)
    await expect(configGet(botsDir, 'nobody', 'BOT_EMOJI')).rejects.toThrow('no such agent: nobody')
  })

  test('a rename keeps the display name; the ID itself or nothing clears it; an unknown agent is a 404', async () => {
    const h = home({ helperbot: 'BOT_CMD=claude\n' })
    const botsDir = join(h, 'bots')
    expect(await renameBot(botsDir, 'helperbot', '  Helper\nBot ')).toBe('Helper Bot')
    expect(await configGet(botsDir, 'helperbot', 'BOT_DISPLAY_NAME')).toBe('Helper Bot')
    expect(await renameBot(botsDir, 'helperbot', 'helperbot')).toBe('')
    expect(await configGet(botsDir, 'helperbot', 'BOT_DISPLAY_NAME')).toBe('')
    const err = await renameBot(botsDir, 'nobody', 'X').catch(e => e)
    expect(err).toBeInstanceOf(RenameError)
    expect(err.status).toBe(404)
  })

  test('disabled is one setting, and the one check refuses with the way back', () => {
    expect([isDisabled({ AGENT_DISABLED: '1' }), isDisabled({ AGENT_DISABLED: 'yes' }), isDisabled({}), isDisabled(null)]).toEqual([true, true, false, false])
    expect(() => assertNotDisabled('helperbot', { AGENT_DISABLED: 'true' })).toThrow('seeyourai agent enable helperbot')
    expect(() => assertNotDisabled('helperbot', {})).not.toThrow()
  })

  test('a shortcut is made, noted, and removed from where it was noted', async () => {
    const h = home({})
    const bin = join(h, 'bin')
    const link = await addShortcut(h, ['/usr/bin/true'], bin, 'helperbot')
    expect(link).toBe(join(bin, 'helperbot'))
    expect(readFileSync(link, 'utf8')).toContain("seeyourai alias for 'helperbot'")
    expect(await notedShortcut(h, 'helperbot')).toBe(link)
    // Removing looks where it was noted, not in the folder the caller would have used.
    expect(await removeShortcut(h, 'helperbot', join(h, 'elsewhere'))).toBe(link)
    expect(existsSync(link)).toBe(false)
    expect(await notedShortcut(h, 'helperbot')).toBe(null)
    expect(await removeShortcut(h, 'helperbot', bin)).toBe(null)
  })

  test('the lock lets one thing happen at a time, and is gone after', async () => {
    const h = home({})
    const order: string[] = []
    await Promise.all([
      withBotLock(h, 'helperbot', 'restart', async () => { order.push('a+'); await Bun.sleep(30); order.push('a-') }),
      Bun.sleep(5).then(() => withBotLock(h, 'helperbot', 'start', async () => { order.push('b') }).catch(e => order.push(`busy: ${e.message}`))),
    ])
    expect(order[0]).toBe('a+')
    expect(order).toContain('busy: helperbot is being restarted right now')
    expect(await withBotLock(h, 'helperbot', 'stop', async () => 'done')).toBe('done')
  })

  test('the context is worked out from the declaration alone', async () => {
    const brain = join(mkdtempSync('/tmp/agents-door-brain-'), 'helperbot-brain')
    const h = home({ helperbot: `BOT_DIR=${brain}\nBOT_CMD=claude\nGIT_SYNC=off\n` })
    const ctx = await resolveBotContext({
      selfHarnessDir: process.cwd(), botEnvPath: join(h, 'bots', 'helperbot.env'), botNameOverride: 'helperbot',
      env: { PATH: process.env.PATH!, HOME: h, SEEYOURAI_HOME: h },
    })
    expect(ctx).toMatchObject({ botName: 'helperbot', botDir: brain, tmuxSession: 'helperbot', gitSync: 'off' })
    expect(ctx.botCmd).toStartWith('claude')
  })
})

describe('names.ts', () => {
  test('usernames: an agent is found by its ID, name or username, in any case', () => {
    const h = home({ helperbot: 'BOT_ID=agent_0123456789abcdef0123456789abcdef\nBOT_USERNAME=Helper\n', other: '' })
    expect(readBotNames(h).map(b => [b.name, b.username])).toEqual([['helperbot', 'Helper'], ['other', 'other']])
    expect(resolveBot(h, 'helper')?.name).toBe('helperbot')
    expect(resolveBot(h, 'agent_0123456789abcdef0123456789abcdef')?.name).toBe('helperbot')
    expect(resolveBot(h, 'nobody')).toBe(null)
    expect(readBotNames(join(h, 'none'))).toEqual([])
  })
})

describe('view.ts', () => {
  test('names: the rule, the label, the display name check and a mention', () => {
    expect([BOT_NAME_RE.test('helper-bot_1'), BOT_NAME_RE.test('-x'), BOT_NAME_RE.test('a b')]).toEqual([true, false, false])
    expect([labelOf('helperbot', 'Helper'), labelOf('helperbot', '  '), labelOf('helperbot')]).toEqual(['Helper', 'helperbot', 'helperbot'])
    expect(checkDisplayName('x'.repeat(61))).toMatchObject({ ok: false })
    expect(checkDisplayName('')).toEqual({ ok: true, name: null })
    const bots = [{ name: 'helperbot', username: 'helper' }, { name: 'other', username: 'o' }]
    expect(resolveBotFromList('HELPER', bots)?.name).toBe('helperbot')
    expect(resolveBotFromList('', bots)).toBe(null)
  })
})
