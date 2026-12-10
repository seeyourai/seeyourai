// App talk API tokens: hashing, verifying, scoping (lib/access/app-tokens) and the CLI verbs.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  APP_TOKEN_PREFIX,
  appMayUse,
  appTokensPath,
  createAppToken,
  loadAppTokens,
  parseBearer,
  revokeAppToken,
  sanitizeAppTokens,
  verifyAppToken,
} from '../src/lib/access/app-tokens.ts'
import { digest } from '../src/lib/access/auth-store.ts'
import { appCreate, appList, appRevoke } from '../src/cli/app-tokens-cli.ts'
import { mkdtemp } from './tmp'

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'app-tokens-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('app tokens', () => {
  test('create stores only a digest, at 0600, and the token verifies', async () => {
    const r = await createAppToken(dir, 'frontdesk', ['alphabot', 'betabot'])
    if (!r.ok) throw new Error(r.error)
    expect(r.token.startsWith(APP_TOKEN_PREFIX)).toBe(true)
    const raw = await readFile(appTokensPath(dir), 'utf8')
    expect(raw).not.toContain(r.token)
    expect(raw).not.toContain(r.token.slice(APP_TOKEN_PREFIX.length))
    expect(r.app.tokenHash).toBe(await digest(r.token))
    expect((await stat(appTokensPath(dir))).mode & 0o777).toBe(0o600)
    const file = await loadAppTokens(dir)
    expect((await verifyAppToken(file, r.token))?.name).toBe('frontdesk')
  })

  test('a wrong, truncated, unprefixed or missing token does not verify', async () => {
    const r = await createAppToken(dir, 'frontdesk', ['alphabot'])
    if (!r.ok) throw new Error(r.error)
    const file = await loadAppTokens(dir)
    expect(await verifyAppToken(file, null)).toBeNull()
    expect(await verifyAppToken(file, '')).toBeNull()
    expect(await verifyAppToken(file, r.token.slice(0, -1))).toBeNull()
    expect(await verifyAppToken(file, `${r.token}x`)).toBeNull()
    expect(await verifyAppToken(file, r.token.slice(APP_TOKEN_PREFIX.length))).toBeNull()
    // The digest itself is not a credential.
    expect(await verifyAppToken(file, r.app.tokenHash)).toBeNull()
  })

  test('two apps: each token maps to its own app and bot list', async () => {
    const a = await createAppToken(dir, 'one', ['alphabot'])
    const b = await createAppToken(dir, 'two', ['betabot'])
    if (!a.ok || !b.ok) throw new Error('create failed')
    const file = await loadAppTokens(dir)
    const appA = (await verifyAppToken(file, a.token))!
    const appB = (await verifyAppToken(file, b.token))!
    expect(appA.name).toBe('one')
    expect(appB.name).toBe('two')
    expect(appMayUse(appA, 'alphabot')).toBe(true)
    expect(appMayUse(appA, 'betabot')).toBe(false)
    expect(appMayUse(appB, 'betabot')).toBe(true)
    expect(appMayUse(appA, 'alphabot@otherhost')).toBe(false)
  })

  test('validation: names, duplicate apps, remote bots, empty lists', async () => {
    expect((await createAppToken(dir, 'bad name', ['alphabot'])).ok).toBe(false)
    expect((await createAppToken(dir, 'ok', ['alphabot@host']))).toMatchObject({ ok: false })
    expect((await createAppToken(dir, 'ok', ['../etc']))).toMatchObject({ ok: false })
    expect((await createAppToken(dir, 'ok', [' ', '']))).toMatchObject({ ok: false })
    const first = await createAppToken(dir, 'ok', ['alphabot', 'alphabot'])
    expect(first.ok && first.app.bots).toEqual(['alphabot'])
    expect((await createAppToken(dir, 'ok', ['alphabot'])).ok).toBe(false)
  })

  test('revoke removes the app and its token stops verifying', async () => {
    const r = await createAppToken(dir, 'gone', ['alphabot'])
    if (!r.ok) throw new Error(r.error)
    expect(await revokeAppToken(dir, 'gone')).toBe(true)
    expect(await revokeAppToken(dir, 'gone')).toBe(false)
    expect(await verifyAppToken(await loadAppTokens(dir), r.token)).toBeNull()
  })

  test('a corrupt or hand-mangled file authorizes nothing and does not throw', async () => {
    await writeFile(appTokensPath(dir), '{not json')
    expect(await loadAppTokens(dir)).toEqual({ apps: [] })
    const s = sanitizeAppTokens({
      apps: [
        { name: 'ok', tokenHash: 'a'.repeat(43), bots: ['alphabot', 'x@y', 7] },
        { name: 'ok', tokenHash: 'b'.repeat(43), bots: [] }, // duplicate name dropped
        { name: 'nohash', bots: ['alphabot'] },
        { name: 'shorthash', tokenHash: 'abc', bots: ['alphabot'] },
        null,
      ],
    })
    expect(s.apps.map(a => a.name)).toEqual(['ok'])
    expect(s.apps[0]!.bots).toEqual(['alphabot'])
  })

  test('parseBearer', () => {
    expect(parseBearer('Bearer abc')).toBe('abc')
    expect(parseBearer('bearer   abc  ')).toBe('abc')
    expect(parseBearer('Basic abc')).toBeNull()
    expect(parseBearer('Bearer')).toBeNull()
    expect(parseBearer('Bearer a b')).toBeNull()
    expect(parseBearer(null)).toBeNull()
  })
})

describe('app CLI verbs', () => {
  test('create prints the token once; list never shows it; revoke', async () => {
    const created = await appCreate('frontdesk', ['alphabot'], { seeyouraiHome: dir })
    expect(created.ok).toBe(true)
    const token = /\b(bhapp_[A-Za-z0-9_-]+)/.exec(created.text)?.[1]
    expect(token).toBeTruthy()
    const listed = await appList({ seeyouraiHome: dir })
    expect(listed).toContain('frontdesk')
    expect(listed).toContain('alphabot')
    expect(listed).not.toContain(token!)
    expect((await appRevoke('frontdesk', { seeyouraiHome: dir })).ok).toBe(true)
    expect((await appRevoke('frontdesk', { seeyouraiHome: dir })).ok).toBe(false)
    expect(await appList({ seeyouraiHome: dir })).toContain('no app tokens')
  })

  test('create warns about a bot that does not exist here', async () => {
    const r = await appCreate('frontdesk', ['ghostbot'], {
      seeyouraiHome: dir,
      gather: { seeyouraiHome: dir, includeDeclared: true, hasSession: async () => false },
    })
    expect(r.ok).toBe(true)
    expect(r.text).toContain("no agent 'ghostbot'")
  })
})
