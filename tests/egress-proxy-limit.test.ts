import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { connect, createServer, type Socket } from 'node:net'
import { MAX_OPEN, startEgressProxy } from '../src/lib/jobs/egress-proxy.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test } = needs('listen')

/** Asks the proxy for a tunnel and gives the first line it answers with. */
const ask = (port: number, held: Socket[]) => new Promise<string>((res, rej) => {
  const s = connect({ host: '127.0.0.1', port }, () => s.write('CONNECT registry.example.com:443 HTTP/1.1\r\n\r\n'))
  held.push(s)
  s.once('data', d => res(d.toString().split('\r\n')[0]!))
  s.once('error', rej)
})

async function withProxy(maxOpen: number | undefined, run: (port: number, events: string[], refused: () => number) => Promise<void>) {
  const up = createServer(s => { s.on('error', () => {}) })
  await new Promise<void>(r => up.listen(0, '127.0.0.1', () => r()))
  const upPort = (up.address() as { port: number }).port
  const events: string[] = []
  const held: Socket[] = []
  const p = await startEgressProxy({
    hosts: [], anyHost: true, auth: false, ...(maxOpen ? { maxOpen } : {}), resolve: async () => ['203.0.113.7'], ownAddress: () => false,
    dial: () => connect({ host: '127.0.0.1', port: upPort }), onEvent: l => events.push(l),
  })
  try { await run(p.port, events, () => p.refusedCount) } finally {
    for (const s of held) s.destroy()
    await p.close()
    up.close()
  }
}

test('an install that keeps 63 connections open to its registry can still reach another host', async () => {
  // What a real install of this repo does; each tunnel is two connections. With room for 64 in all, the rest were dropped.
  expect(MAX_OPEN).toBeGreaterThanOrEqual(4 * 64)
  await withProxy(undefined, async (port, events) => {
    const held: Socket[] = []
    const answers = await Promise.all(Array.from({ length: 70 }, () => ask(port, held)))
    for (const s of held) s.destroy()
    expect(new Set(answers)).toEqual(new Set(['HTTP/1.1 200 Connection established']))
    expect(events.filter(e => e.includes('too many'))).toEqual([])
  })
})

test('over the limit it answers and says so once, and it is not counted as a refusal', async () => {
  await withProxy(2, async (port, events, refused) => {
    const held: Socket[] = []
    expect(await ask(port, held)).toContain('200')
    expect(await ask(port, held)).toContain('503')
    expect(await ask(port, held)).toContain('503')
    for (const s of held) s.destroy()
    expect(events.filter(e => e.includes('too many connections at once'))).toHaveLength(1)
    expect(refused()).toBe(0)
  })
})
