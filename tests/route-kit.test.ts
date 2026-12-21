// The route kit (src/commands/route-kit.ts): the exact answers every route shares,
// byte for byte, since pages and clients read them.

import { describe, expect, test } from 'bun:test'
import { botFromPath, errorText, failed } from '../src/commands/route-kit.ts'
import { hasFullAccess, requireFull } from '../src/access/require.ts'
import { no, NO_STORE, nostore } from '../src/lib/core/refusal.ts'

const read = async (r: Response) => ({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() })

describe('answers', () => {
  test('no(): the error and anything more, never cached', async () => {
    expect(await read(no('gone', 404))).toEqual({
      status: 404,
      headers: { 'cache-control': 'no-store', 'content-type': 'application/json;charset=utf-8' },
      body: '{"error":"gone"}',
    })
    expect((await read(no('busy', 409, { reason: 'busy' }))).body).toBe('{"error":"busy","reason":"busy"}')
  })

  test('failed(): what the exception says, with no cache header', async () => {
    expect(await read(failed(new Error('boom')))).toEqual({
      status: 500, headers: { 'content-type': 'application/json;charset=utf-8' }, body: '{"error":"boom"}',
    })
    expect((await read(failed('plain', 400))).body).toBe('{"error":"plain"}')
    expect(errorText(new TypeError('t'))).toBe('t')
    expect(errorText(42)).toBe('42')
  })

  test('nostore is the response options, NO_STORE the header', () => {
    expect(nostore).toEqual({ headers: { 'cache-control': 'no-store' } })
    expect(NO_STORE).toEqual({ 'cache-control': 'no-store' })
  })
})

describe('access', () => {
  test('full access, or no gate at all; anything else is refused', async () => {
    expect([hasFullAccess(undefined), hasFullAccess('full'), hasFullAccess('login'), hasFullAccess('host')]).toEqual([true, true, false, false])
    expect(requireFull('full')).toBeNull()
    expect(requireFull(undefined)).toBeNull()
    const r = await read(requireFull('login')!)
    expect([r.status, r.body, r.headers['cache-control']]).toEqual([403, '{"error":"not allowed from this device"}', 'no-store'])
  })
})

describe('the bot in a path', () => {
  test('decoded, and only the characters a path pattern would match', () => {
    expect(botFromPath('/api/bot/alpha/config', 'config')).toBe('alpha')
    expect(botFromPath('/api/bot/a.b_c-1/send-command', 'send-command')).toBe('a.b_c-1')
    expect(botFromPath('/api/bot/a%2Db/restart', 'restart')).toBe('a-b')
    expect(botFromPath('/api/bot/a%20b/restart', 'restart')).toBeNull()
    expect(botFromPath('/api/bot/a%2Fb/restart', 'restart')).toBeNull()
    expect(botFromPath('/api/bot//restart', 'restart')).toBeNull()
    expect(() => botFromPath('/api/bot/%E0%A4%A/restart', 'restart')).toThrow()
  })
})
