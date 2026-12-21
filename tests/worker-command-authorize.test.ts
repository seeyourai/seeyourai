// A worker confirms each management command with its primary before running it (authorizeWorkerCommand).
// "Cannot say right now" (a Tailscale lookup that failed or timed out, here or at the primary) is asked again a
// few times; a real no (another machine, a command the primary no longer has, a wrong proof) is final at once.
// An injected Tailscale, fetch and pause; no network, no port, no daemon.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { commandProof, type WorkerCommandClaim } from '../src/workers/worker-commands.ts'
import { AUTHORIZE_RETRY_MS, AUTHORIZE_TRIES, authorizeWorkerCommand } from '../src/workers/worker-manage.ts'
import { loadPrimary, primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-worker', hostname: 'demo-worker', ips: ['100.64.0.2'] })
const OTHER = node({ nodeId: 'nx', name: 'demo-other', hostname: 'demo-other', ips: ['127.0.0.1'] })

async function joined(): Promise<{ home: string; primary: PrimaryFile }> {
  const home = await mkdtemp(join(tmpdir(), 'syai-authorize-'))
  temps.push(home)
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-worker', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  return { home, primary: (await loadPrimary(home))! }
}

/** Tailscale here: `primaryAt()` says who holds the primary's address right now (null: the lookup failed, as a timed-out `tailscale whois` does). */
const tailnetWith = (primaryAt: () => TailnetNode | null): Tailnet => ({
  whois: async ip => ip === '127.0.0.1' ? primaryAt() : [WORKER].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self: WORKER, peers: [PRIMARY] }),
})

const claim: WorkerCommandClaim = { id: 'c-0000000000', kind: 'update', version: '2026.12.2', source: 'official' }
const delivery = 'a'.repeat(32)

/** The primary's authorization route: a right proof for what was asked, or `answer` instead while it returns a response. */
function primaryRoute(token: string, answer: (n: number) => Response | null = () => null) {
  const asks: { nonce: string }[] = []
  const fetch = async (_url: string, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as { nonce: string; command: WorkerCommandClaim; deliveryNonce: string }
    asks.push({ nonce: body.nonce })
    const other = answer(asks.length)
    if (other) return other
    return Response.json({ proof: commandProof(await digest(token), body.nonce, body.command, body.deliveryNonce) })
  }
  return { fetch, asks }
}

describe('authorizing a worker command', () => {
  test('a Tailscale lookup that failed once (as a slow `tailscale` call times out) is asked again, and the command goes ahead', async () => {
    const { home, primary } = await joined()
    let lookupDown = true
    const pauses: number[] = []
    const route = primaryRoute(primary.token)
    await authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => (lookupDown ? null : PRIMARY)),
      fetch: route.fetch,
      pause: async ms => { pauses.push(ms); lookupDown = false },
    })
    expect(pauses).toEqual([AUTHORIZE_RETRY_MS])
    expect(route.asks).toHaveLength(1)
  })

  test('Tailscale that still cannot say after every try fails it, and nothing is sent to the primary', async () => {
    const { home, primary } = await joined()
    const pauses: number[] = []
    const route = primaryRoute(primary.token)
    await expect(authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => null), fetch: route.fetch, pause: async ms => { pauses.push(ms) },
    })).rejects.toThrow('Tailscale could not confirm the primary')
    expect(pauses).toHaveLength(AUTHORIZE_TRIES - 1)
    expect(route.asks).toHaveLength(0)
  })

  test('another machine at the primary\'s address is refused at once, never asked again', async () => {
    const { home, primary } = await joined()
    const pauses: number[] = []
    const route = primaryRoute(primary.token)
    await expect(authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => OTHER), fetch: route.fetch, pause: async ms => { pauses.push(ms) },
    })).rejects.toThrow('no longer matches the enrolled Tailscale node')
    expect(pauses).toEqual([])
    expect(route.asks).toHaveLength(0)
  })

  test('a lookup that fails only on the check after the primary\'s answer is asked again too', async () => {
    const { home, primary } = await joined()
    let lookupDown = false
    const route = primaryRoute(primary.token, () => { lookupDown = true; return null })
    let pauses = 0
    await authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => (lookupDown ? null : PRIMARY)), fetch: route.fetch,
      pause: async () => { pauses++; lookupDown = false },
    })
    expect(pauses).toBe(1)
  })

  test('the primary\'s "could not be verified just now" (revoked: false) is asked again with a fresh nonce', async () => {
    const { home, primary } = await joined()
    const route = primaryRoute(primary.token, n => (n === 1 ? Response.json({ error: 'could not be verified', revoked: false }, { status: 401 }) : null))
    let pauses = 0
    await authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => PRIMARY), fetch: route.fetch, pause: async () => { pauses++ },
    })
    expect(route.asks).toHaveLength(2)
    expect(route.asks[0]!.nonce).not.toBe(route.asks[1]!.nonce)
    expect(pauses).toBe(1)
  })

  test('"could not be verified" on every try still fails', async () => {
    const { home, primary } = await joined()
    const route = primaryRoute(primary.token, () => Response.json({ revoked: false }, { status: 401 }))
    await expect(authorizeWorkerCommand(home, primary, claim, delivery, {
      tailnet: tailnetWith(() => PRIMARY), fetch: route.fetch, pause: async () => {},
    })).rejects.toThrow('the primary no longer authorizes this command')
    expect(route.asks).toHaveLength(AUTHORIZE_TRIES)
  })

  for (const [what, res] of [
    ['no matching active command (404)', () => Response.json({ error: 'no matching active command' }, { status: 404 })],
    ['revoked (401, revoked: true)', () => Response.json({ revoked: true }, { status: 401 })],
    ['an older primary\'s bare 401', () => new Response(null, { status: 401 })],
    ['a proof that does not match', () => Response.json({ proof: 'f'.repeat(64) })],
  ] as const) {
    test(`a real no is final at once: ${what}`, async () => {
      const { home, primary } = await joined()
      const route = primaryRoute(primary.token, res)
      let pauses = 0
      await expect(authorizeWorkerCommand(home, primary, claim, delivery, {
        tailnet: tailnetWith(() => PRIMARY), fetch: route.fetch, pause: async () => { pauses++ },
      })).rejects.toThrow('the primary no longer authorizes this command')
      expect(route.asks).toHaveLength(1)
      expect(pauses).toBe(0)
    })
  }
})
