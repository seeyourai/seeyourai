// Which other host is this (lib/access/host-credential), against a Tailscale that is made up.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authHosts, authPin, authRequire, authSetPassword, authStatus } from '../src/commands/auth.ts'
import { authDir, loadAuth, verifyPassword } from '../src/lib/access/auth-store.ts'
import { createHostVerifier, findHost, nodeFromStatus, nodeFromWhois, type Tailnet, type TailnetNode } from '../src/lib/access/host-credential.ts'
import { mkdtemp } from './tmp'

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n1', userId: '7', tagged: false, name: 'linuxbox', hostname: 'linuxbox', ips: ['100.64.0.9'], ...o })
const SELF = node({ nodeId: 'me', name: 'homebot', hostname: 'homebot', ips: ['100.64.0.1'] })
const net = (peers: TailnetNode[], o: Partial<Tailnet> = {}): Tailnet => ({
  whois: async ip => [SELF, ...peers].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self: SELF, peers }),
  ...o,
})
const LISTED = [{ name: 'linuxbox', nodeId: 'n1', addedAt: 1 }]

describe('who it is', () => {
  test('a listed machine of the same owner, by node id', async () => {
    const v = createHostVerifier(net([node({})]))
    expect(await v('100.64.0.9', LISTED)).toEqual({ kind: 'listed', name: 'linuxbox', aliases: ['linuxbox', 'linuxbox', '100.64.0.9'], chat: false, nodeId: 'n1' })
    expect(await v('::ffff:100.64.0.9', LISTED)).toMatchObject({ kind: 'listed' })
    expect(await v('100.64.0.9', [])).toEqual({ kind: 'unlisted', name: 'linuxbox', nodeId: 'n1', aliases: ['linuxbox', 'linuxbox', '100.64.0.9'] })
    expect(await v('100.64.0.1', LISTED)).toEqual({ kind: 'self', name: 'homebot' })
    for (const ip of ['100.64.0.77', '127.0.0.1', '', null, undefined, 'linuxbox', '--help']) expect([ip, await v(ip, LISTED)]).toEqual([ip, { kind: 'unknown' }])
  })
  test('a machine that takes a listed name is not that machine', async () => {
    const v = createHostVerifier(net([node({ nodeId: 'n2' })]))
    expect(await v('100.64.0.9', LISTED)).toEqual({ kind: 'unlisted', name: 'linuxbox', nodeId: 'n2', aliases: ['linuxbox', 'linuxbox', '100.64.0.9'] })
  })
  test('a listed machine that renames itself keeps the listed name', async () => {
    const v = createHostVerifier(net([node({ name: 'otherbot', hostname: 'otherbot' })]))
    expect(await v('100.64.0.9', LISTED)).toMatchObject({ kind: 'listed', name: 'linuxbox' })
  })
  test('tagged machines share one user id and have no owner', async () => {
    const me = node({ ...SELF, tagged: true })
    expect((await createHostVerifier(net([node({ tagged: true })], { status: async () => ({ self: me, peers: [] }) }))('100.64.0.9', LISTED)).kind).toBe('unknown')
    expect((await createHostVerifier(net([node({ tagged: true })]))('100.64.0.9', LISTED)).kind).toBe('unknown')
    expect(await findHost('linuxbox', net([node({ tagged: true })]))).toEqual({ error: expect.stringContaining('tagged') })
    expect(await findHost('linuxbox', net([node({})], { status: async () => ({ self: me, peers: [node({})] }) }))).toEqual({ error: expect.stringContaining('this machine is tagged') })
  })
  test("somebody else's machine, or an address it only routes for, is nobody", async () => {
    expect(await createHostVerifier(net([node({ userId: '8' })]))('100.64.0.9', LISTED)).toEqual({ kind: 'unknown' })
    expect(await createHostVerifier(net([], { whois: async () => node({}) }))('192.0.2.5', LISTED)).toEqual({ kind: 'unknown' })
  })
  test('Tailscale cannot say: nobody', async () => {
    expect(await createHostVerifier(net([node({})], { whois: async () => { throw new Error('x') } }))('100.64.0.9', LISTED)).toEqual({ kind: 'unknown' })
    expect(await createHostVerifier(net([node({})], { status: async () => null }))('100.64.0.9', LISTED)).toEqual({ kind: 'unknown' })
  })
  test('entries that make no sense list nobody', async () => {
    const v = createHostVerifier(net([node({})]))
    for (const bad of [[{ nodeId: 'n1' }], [{ name: 'unverified', nodeId: 'n1' }], [{ name: 'a b', nodeId: 'n1' }], [{ name: '', nodeId: 'n1' }]]) {
      expect([bad, (await v('100.64.0.9', bad as never)).kind]).toEqual([bad, 'unlisted'])
    }
  })
  test('answers are kept for a minute, and taking a host off the list is not', async () => {
    let asked = 0, t = 0
    const v = createHostVerifier(net([node({})], { whois: async () => { asked++; return node({}) } }), { now: () => t })
    await v('100.64.0.9', LISTED); await v('100.64.0.9', LISTED)
    expect(asked).toBe(1)
    expect((await v('100.64.0.9', [])).kind).toBe('unlisted')
    t = 61_000
    await v('100.64.0.9', LISTED)
    expect(asked).toBe(2)
  })
})

test('what Tailscale prints', () => {
  expect(nodeFromWhois({ Node: { ID: 5, StableID: 'nXYZ', Name: 'LinuxBox.example.ts.net.', User: 7, Addresses: ['100.64.0.9/32', 'fd7a::9/128'], Hostinfo: { Hostname: 'Box.local' } } }))
    .toEqual({ nodeId: 'nXYZ', userId: '7', tagged: false, name: 'linuxbox', hostname: 'box', ips: ['100.64.0.9', 'fd7a::9'] })
  expect(nodeFromStatus({ ID: 'nXYZ', HostName: 'Box', DNSName: 'linuxbox.example.ts.net.', UserID: 7, TailscaleIPs: ['100.64.0.9'], Tags: ['tag:a'] }))
    .toEqual({ nodeId: 'nXYZ', userId: '7', tagged: true, name: 'linuxbox', hostname: 'box', ips: ['100.64.0.9'] })
  for (const bad of [null, {}, { Node: {} }, { Node: { StableID: 'x', User: '7' } }]) expect(nodeFromWhois(bad)).toBe(null)
  for (const bad of [null, 'x', {}, { ID: 'x' }]) expect(nodeFromStatus(bad)).toBe(null)
})

describe('on the machine', () => {
  const homes: string[] = []
  afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })
  const home = async () => { const h = await mkdtemp(join(tmpdir(), 'syai-hosts-')); homes.push(h); return { seeyouraiHome: h } }
  const state = (d: { seeyouraiHome: string }) => loadAuth(authDir(d.seeyouraiHome))

  test('auth hosts: add, list, remove', async () => {
    const d = { ...(await home()), tailnet: net([node({}), node({ nodeId: 'n3', name: 'theirs', userId: '8', ips: ['100.64.0.10'] })]) }
    expect(await authHosts(['add', 'LinuxBox'], d)).toContain('Added linuxbox')
    await authHosts(['add', 'linuxbox'], d)
    expect((await state(d)).hosts.map(h => [h.name, h.nodeId])).toEqual([['linuxbox', 'n1']])
    expect(await authHosts([], d)).toContain('linuxbox')
    for (const bad of ['theirs', 'nobody', 'unverified', '../x', 'homebot']) expect([bad, await authHosts(['add', bad], d)]).toEqual([bad, expect.stringContaining('Not added')])
    expect(await authHosts(['add'], d)).toContain('usage')
    expect(await authHosts(['remove', 'linuxbox'], d)).toContain('Removed')
    expect((await state(d)).hosts).toEqual([])
    expect(await findHost('linuxbox', { whois: async () => null, status: async () => null })).toEqual({ error: expect.stringContaining('Tailscale is not running') })
  })

  test('mail and chat are two grants', async () => {
    const d = { ...(await home()), tailnet: net([node({})]) }
    const plain = await authHosts(['add', 'linuxbox'], d)
    expect(plain).toContain('No chat')
    expect((await state(d)).hosts[0]!.chat).toBeUndefined()
    const v = async () => createHostVerifier(d.tailnet)('100.64.0.9', (await state(d)).hosts)
    expect(await v()).toMatchObject({ kind: 'listed', chat: false })
    const chat = await authHosts(['add', 'linuxbox', '--chat'], d)
    expect(chat).toContain('as if a person had typed it')
    expect(chat).toContain('If linuxbox does not require sign-in itself')
    expect(await v()).toMatchObject({ kind: 'listed', chat: true })
    for (const said of [await authHosts([], d), await authStatus(d)]) expect(said).toContain('linuxbox — mail and chat')
    await authHosts(['add', 'linuxbox'], d)
    expect(await v()).toMatchObject({ kind: 'listed', chat: false })
    expect(await authHosts([], d)).toContain('linuxbox — mail,')
    for (const bad of [['--chat'], ['remove', 'linuxbox', '--chat'], ['add', '--chat']]) expect([bad, await authHosts(bad, d)]).toEqual([bad, expect.stringContaining('usage')])
  })

  test('what auth pin and auth require warn about', async () => {
    const d = { ...(await home()), risks: async () => ['Tailscale here runs in userspace mode'] }
    expect(await authPin('482913', d)).toContain('refused until now (HTTP 403)')
    expect(await authPin('482914', d)).not.toContain('403')
    for (const want of ['watch', 'on'] as const) {
      const said = await authRequire(want, d)
      expect(said).toContain('userspace mode')
      expect(said).toContain('SEEYOURAI_TRUST_LOOPBACK=0')
    }
    expect(await authRequire('on', d)).toContain('The PIN is the only way in')
    await authSetPassword('correct horse battery', d)
    expect(await authRequire('on', { ...d, risks: async () => [] })).not.toContain('⚠')
    expect(await authRequire('on', { ...d, risks: async () => { throw new Error('x') } })).toContain('REQUIRED')
    const p = await home()
    await authSetPassword('correct horse battery', p)
    expect(await authPin('482913', p)).not.toContain('403')
  })

  test('auth pin and auth require', async () => {
    const d = await home()
    expect(await authRequire('on', d)).toContain('Refusing')
    expect(await authPin('123456', d)).toContain('Not set')
    expect((await state(d)).pinHash).toBe(null)
    expect(await authPin('482913', d)).toContain('PIN set')
    const s = await state(d)
    expect(s.pinHash).not.toContain('482913')
    expect(await verifyPassword('482913', s.pinHash)).toBe(true)
    expect(s.enforce || s.watch).toBe(false)
    expect(await authStatus(d)).toContain('Sign-in: OFF')
    await authRequire('watch', d)
    expect(await authStatus(d)).toContain('Sign-in: WATCH')
    await authRequire('on', d)
    expect(await authStatus(d)).toContain('Sign-in: REQUIRED')
    expect(await authPin(null, d)).toContain('Refusing')
    expect((await state(d)).pinHash).not.toBe(null)
    await authSetPassword('correct horse battery', d)
    expect(await authPin(null, d)).toContain('PIN off')
    await authPin('482913', d)
    expect(await authRequire('off', d)).toContain('no longer required')
    expect((await state(d)).enforce || (await state(d)).watch).toBe(false)
    await authPin(null, d)
    expect((await state(d)).pinHash).toBe(null)
  })
})
