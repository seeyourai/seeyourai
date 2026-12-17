// WHOSE MAIL IT IS, on a real daemon: a host that sends mail with the host header is
// named by its listed name, not the one it claims; anything else is marked unverified;
// and who counts as the operator.
//
// A test can only dial from this machine. With `trustLoopback: false` that is not
// enough to be let in, so 127.0.0.1 stands in for any other device.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherMail, ingestRemoteRecord, operatorConversation, operatorThreads } from '../src/commands/mail.ts'
import { renderMailContent, UNVERIFIED_NOTE } from '../channels/mail/mail.ts'
import { HOST_CALL } from '../src/lib/access/host-credential.ts'
import { DEVICE, post, said, signIn, withDaemon, type H } from './fixtures/live-daemon.ts'
import { mkdtemp } from './tmp'

describe('whose mail it is', () => {
  const rec = (o: Record<string, unknown> = {}) => ({ from: 'betabot@linuxbox', to: 'alphabot', text: 'hello', id: crypto.randomUUID().slice(0, 8), ts: '2026-01-01T00:00:00Z', hops: 1, conversation_id: 'c1', ...o })
  const inbox = async (h: H) => {
    const dir = join(h.home, 'mail', 'alphabot', 'inbox')
    return Promise.all((await readdir(dir)).filter(f => f.endsWith('.json')).map(async f => JSON.parse(await readFile(join(dir, f), 'utf8'))))
  }

  needs('listen').test('a listed host: its listed name, and not one it claims', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      h.verdict.v = { kind: 'listed', name: 'linuxbox', aliases: ['linuxbox', 'box'], chat: false }
      expect((await post(`${h.http}/api/mail`, rec(), HOST_CALL)).status).toBe(200)
      expect((await post(`${h.http}/api/mail`, rec({ from: 'betabot@box' }), HOST_CALL)).status).toBe(200)
      expect((await post(`${h.http}/api/mail`, rec({ from: 'betabot' }), HOST_CALL)).status).toBe(200)
      expect((await post(`${h.http}/api/mail`, rec({ from: 'betabot@elsewhere' }), HOST_CALL)).status).toBe(400)
      const got = await inbox(h)
      expect(got.map(m => m.from)).toEqual(['betabot@linuxbox', 'betabot@linuxbox', 'betabot@linuxbox'])
      expect(got.some(m => 'unverified' in m)).toBe(false)
    })
  })

  needs('listen').test('a listed host without the header is told to update', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      h.verdict.v = { kind: 'listed', name: 'linuxbox', aliases: [], chat: true }
      const r = await post(`${h.http}/api/mail`, rec())
      expect([r.status, await said(r)]).toEqual([401, expect.stringContaining('update seeyourai there')])
      expect(h.logs.some(l => l.includes('linuxbox'))).toBe(true)
    })
  })

  needs('listen').test('an unlisted host is refused with what to do', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      h.verdict.v = { kind: 'unlisted', name: 'linuxbox' }
      const r = await post(`${h.http}/api/mail`, rec())
      expect(r.status).toBe(401)
      expect(await said(r)).toContain('auth hosts add linuxbox')
      expect(await inbox(h)).toEqual([])
      expect(h.logs.some(l => l.includes('auth hosts add linuxbox'))).toBe(true)
    })
  })

  needs('listen').test('anyone else who may post is nobody in particular, whatever name they use', async () => {
    await withDaemon({ mode: 'on' }, async h => {
      const { cookie } = await signIn(h.http)
      const names = ['alphabot', 'dashboard', 'claude_dispatch', 'betabot@linuxbox', 'dashboard@homebot', 'x@unverified', '@', '../../etc', 'a b\nc', 'z'.repeat(99)]
      for (const from of names) {
        const letter = rec({ from, unverified: false, via: 'dashboard', received: [{ by: 'daemon@linuxbox', at: 'x', host: 'linuxbox' }] })
        // A program on this machine: delivered, as nobody in particular.
        expect((await post(`${h.http}/api/mail`, letter)).status).toBe(200)
        // A signed-in browser, or anything through a proxy here, is no computer this one trusts (lib/access/mail-trust): refused.
        expect((await post(`${h.http}/api/mail`, letter, { cookie, 'x-forwarded-for': '100.64.0.9' })).status).toBe(403)
      }
      const got = await inbox(h)
      expect(got.length).toBe(names.length)
      for (const m of got) {
        expect([m.from, /^[A-Za-z0-9._-]{1,40}@unverified$/.test(m.from)]).toEqual([m.from, true])
        expect(m.unverified).toBe(true)
        expect(m.via).toBeUndefined()
        expect(JSON.stringify(m.received ?? [])).not.toContain('linuxbox')
      }
    })
  })

  test('a host that calls itself unverified is unverified', async () => {
    const home = await mkdtemp(join(tmpdir(), 'bh-pin-'))
    try {
      for (const d of ['inbox', 'seen']) await mkdir(join(home, 'mail', 'alphabot', d), { recursive: true })
      const record = await ingestRemoteRecord(home, rec({ from: 'betabot' }), { originHost: 'unverified' })
      expect([record.from, record.unverified]).toEqual(['betabot@unverified', true])
    } finally { await rm(home, { recursive: true, force: true }) }
  })

  needs('listen').test('a sender from another host is never the operator, whatever it is called', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      for (const d of ['inbox', 'seen']) await mkdir(join(h.home, 'mail', 'claude_dispatch', d), { recursive: true })
      h.verdict.v = { kind: 'listed', name: 'hostb', aliases: [], chat: false }
      for (const from of ['claude_dispatch', 'dashboard', 'betabot']) await post(`${h.http}/api/mail`, rec({ from, to: 'claude_dispatch', text: `from ${from}` }), HOST_CALL)
      await post(`${h.http}/api/mail`, rec({ from: 'claude_dispatch', to: 'alphabot', text: 'to a bot' }), HOST_CALL)
      const { messages } = await gatherMail(h.home)
      expect(operatorThreads(messages, 'claude_dispatch').map(t => t.bot).sort()).toEqual(['betabot', 'claude_dispatch@hostb', 'dashboard@hostb'])
      for (const who of ['claude_dispatch@hostb', 'dashboard@hostb', 'betabot']) expect([who, operatorConversation(messages, 'claude_dispatch', who).map(m => m.dir)]).toEqual([who, ['in']])
      // Not in the operator's own talk with the bot it wrote to either.
      expect(operatorConversation(messages, 'claude_dispatch', 'alphabot')).toEqual([])
    })
  })

  needs('listen').test('a chat message from a listed host says so, in the file', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      h.verdict.v = { kind: 'listed', name: 'hostb', aliases: [], chat: true }
      await mkdir(join(h.home, 'bots'), { recursive: true })
      await writeFile(join(h.home, 'bots', 'alphabot.env'), `BOT_NAME=alphabot\nBOT_DIR=${join(h.home, 'bot')}\nBOT_CMD="claude --channels plugin:web@x"\n`)
      const sent = await post(`${h.http}/api/chat/alphabot/threads/voice/send`, { text: 'hello' }, HOST_CALL)
      expect(sent.status).toBe(200)
      const dir = join(h.home, 'channels', 'alphabot', 'web', 'threads')
      const line = JSON.parse((await readFile(join(dir, 'voice.jsonl'), 'utf8')).trim())
      expect(line).toMatchObject({ direction: 'in', text: 'hello', from_host: 'hostb' })
      const { cookie } = await signIn(h.http)
      await post(`${h.http}/api/chat/alphabot/threads/voice/send`, { text: 'mine', from_host: 'hostc' }, { cookie })
      expect((await readFile(join(dir, 'voice.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l).from_host)).toEqual(['hostb', undefined])
      h.verdict.v = { kind: 'listed', name: 'hostb', aliases: [], chat: false }
      expect((await post(`${h.http}/api/chat/alphabot/threads/voice/send`, { text: 'no' }, HOST_CALL)).status).toBe(401)
    })
  })

  needs('listen').test('a sender cannot take the mark off, and a listed one cannot put it on', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      h.verdict.v = { kind: 'listed', name: 'linuxbox', aliases: [], chat: false }
      await post(`${h.http}/api/mail`, rec({ unverified: true }), HOST_CALL)
      expect((await inbox(h))[0].unverified).toBeUndefined()
    })
  })

  needs('listen').test('the bot reads it with the message, and the operator sees it apart', async () => {
    await withDaemon({ mode: 'on' }, async h => {
      await mkdir(join(h.home, 'mail', 'claude_dispatch', 'inbox'), { recursive: true })
      await mkdir(join(h.home, 'mail', 'claude_dispatch', 'seen'), { recursive: true })
      expect((await post(`${h.http}/api/mail`, rec({ from: 'alphabot', to: 'claude_dispatch' }))).status).toBe(200)
      const { messages } = await gatherMail(h.home)
      expect(operatorThreads(messages, 'claude_dispatch').map(t => t.bot)).toEqual(['alphabot@unverified'])
      expect(operatorConversation(messages, 'claude_dispatch', 'alphabot')).toEqual([])
      expect(operatorConversation(messages, 'claude_dispatch', 'alphabot@unverified').map(m => m.text)).toEqual(['hello'])
      expect(renderMailContent({ ...rec(), subject: 'Hi', unverified: true } as never).startsWith(UNVERIFIED_NOTE)).toBe(true)
      expect(renderMailContent({ ...rec(), subject: 'Hi' } as never)).not.toContain('UNVERIFIED')
      const r = await post(`${h.http}/api/inbox`, { bot: 'alphabot@unverified' })
      expect(await r.json()).toMatchObject({ moved: 1 })
    })
  })

  needs('listen').test('from the dashboard: as the operator, and only this machine as a bot', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      const send = (from: string | undefined, headers: Record<string, string>) => post(`${h.http}/api/mailgraph/send`, { to: 'alphabot', text: 'hi', ...(from ? { from } : {}) }, headers)
      expect((await send('dashboard', {})).status).toBe(401)
      const c = await signIn(h.http)
      expect((await send('betabot', c)).status).toBe(403)
      expect((await send('alphabot', c)).status).toBe(403)
      expect((await send('dashboard', c)).status).toBe(200)
      expect((await send(undefined, c)).status).toBe(200)
      expect((await inbox(h)).every(m => m.from === 'dashboard' || m.from === 'claude_dispatch')).toBe(true)
    })
    await withDaemon({ mode: 'on' }, async h => {
      expect((await post(`${h.http}/api/mailgraph/send`, { to: 'alphabot', from: 'betabot', text: 'hi' })).status).toBe(200)
      expect((await post(`${h.http}/api/mailgraph/send`, { to: 'alphabot', from: 'betabot', text: 'hi' }, { 'x-forwarded-for': '100.64.0.9' })).status).toBe(401)
    })
  }, 30_000)

  needs('listen').test('off: exactly as before', async () => {
    await withDaemon({ pin: false }, async h => {
      expect((await post(`${h.http}/api/mail`, rec({ from: 'betabot@linuxbox' }))).status).toBe(200)
      expect((await post(`${h.http}/api/mailgraph/send`, { to: 'alphabot', from: 'betabot', text: 'hi' })).status).toBe(200)
      expect((await inbox(h)).map(m => m.from).sort()).toEqual(['betabot', 'betabot@linuxbox'])
    })
  })
})
