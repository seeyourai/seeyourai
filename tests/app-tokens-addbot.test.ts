// `app add-bot|remove-bot`: change an app's bot list without touching its token.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addBotToApp, appsForBot, appTokensPath, createAppToken, loadAppTokens, removeBotFromApp, verifyAppToken } from '../src/lib/access/app-tokens.ts'
import { appAddBot, appRemoveBot } from '../src/cli/app-tokens-cli.ts'
import { mkdtemp } from './tmp'

let home = ''
const auth = () => join(home, 'auth')
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'app-addbot-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

describe('app add-bot / remove-bot', () => {
  test('adds a bot, keeps the token working and its digest identical, idempotent', async () => {
    const c = await createAppToken(auth(), 'acme', ['alphabot'])
    if (!c.ok) throw new Error(c.error)
    const before = c.app.tokenHash

    const r1 = await addBotToApp(auth(), 'acme', 'acme-a1b2c3d4')
    expect(r1).toMatchObject({ ok: true, changed: true })
    const r2 = await addBotToApp(auth(), 'acme', 'acme-a1b2c3d4')
    expect(r2).toMatchObject({ ok: true, changed: false })

    const file = await loadAppTokens(auth())
    expect(file.apps[0]!.bots).toEqual(['alphabot', 'acme-a1b2c3d4'])
    expect(file.apps[0]!.tokenHash).toBe(before)
    expect((await verifyAppToken(file, c.token))?.name).toBe('acme')
    expect(await appsForBot(auth(), 'acme-a1b2c3d4')).toEqual(['acme'])
  })

  test('refuses an unknown app, a remote bot, a bad name', async () => {
    await createAppToken(auth(), 'acme', ['alphabot'])
    expect((await addBotToApp(auth(), 'nope', 'acme-a1b2c3d4')).ok).toBe(false)
    expect((await addBotToApp(auth(), 'acme', 'acme@otherhost')).ok).toBe(false)
    expect((await addBotToApp(auth(), 'acme', '../x')).ok).toBe(false)
  })

  test('removes a bot; removing the last one leaves an app that authorizes nothing', async () => {
    const c = await createAppToken(auth(), 'acme', ['acme-a1b2c3d4'])
    if (!c.ok) throw new Error(c.error)
    expect(await removeBotFromApp(auth(), 'acme', 'acme-a1b2c3d4')).toMatchObject({ ok: true, changed: true })
    expect(await removeBotFromApp(auth(), 'acme', 'acme-a1b2c3d4')).toMatchObject({ ok: true, changed: false })
    const file = await loadAppTokens(auth())
    expect(file.apps[0]!.bots).toEqual([])
    expect(file.apps[0]!.tokenHash).toBe(c.app.tokenHash)
    expect((await removeBotFromApp(auth(), 'nope', 'x')).ok).toBe(false)
  })

  test('the CLI verbs never print a token', async () => {
    const c = await createAppToken(auth(), 'acme', ['alphabot'])
    if (!c.ok) throw new Error(c.error)
    const a = await appAddBot('acme', 'acme-a1b2c3d4', { seeyouraiHome: home })
    expect(a.ok).toBe(true)
    expect(a.text).toContain('token unchanged')
    expect(a.text).not.toContain('bhapp_')
    const r = await appRemoveBot('acme', 'acme-a1b2c3d4', { seeyouraiHome: home })
    expect(r.ok).toBe(true)
    expect(r.text).not.toContain('bhapp_')
    expect(await readFile(appTokensPath(auth()), 'utf8')).not.toContain(c.token)
  })
})
