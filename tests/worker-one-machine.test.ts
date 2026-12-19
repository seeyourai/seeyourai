// One machine, one name: Add worker starts from the computer's own name, and the Computers page
// lists a worker that is a computer it already knows as ONE card (matched by node id, never name).

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseTailscaleStatus } from '../src/commands/discover.ts'
import { runWorkerCli } from '../src/commands/worker-cli.ts'
import type { TailnetNode, Tailnet } from '../src/lib/access/host-credential.ts'
import { suggestWorkerNames } from '../src/lib/jobs/worker-name.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { mergeWorkers, workerAlias, defaultWorkerName } = (await ui('computer-merge.ts')) as {
  mergeWorkers(peers: unknown[], workers: unknown[]): { computers: { peer: { name: string }; worker?: { name: string } }[]; loose: { name: string }[] }
  workerAlias(peer: unknown, worker: unknown): string | null
  defaultWorkerName(s: string[]): string
}

const node = (name: string, nodeId: string, o: Partial<TailnetNode> = {}): TailnetNode => ({ nodeId, userId: '1', tagged: false, name, hostname: name, ips: [], ...o })
const self = node('demo-host', 'n-host')
const peer = (name: string, nodeId?: string, extra = {}) => ({ name, ip: '100.64.0.9', nodeId, self: false, reachable: true, ...extra })
const worker = (name: string, nodeId?: string) => ({ name, nodeId, connected: true })

describe('the name Add worker starts with', () => {
  test('the owner\'s other computers that are not workers yet, by their own names', () => {
    const st = { self, peers: [node('demo-mac', 'n-mac'), node('demo-linux', 'n-lin'), node('shared-box', 'n-x', { userId: '2' }), node('tagged-box', 'n-t', { tagged: true }), node('demo-host', 'n-host')] }
    expect(suggestWorkerNames(st, [])).toEqual(['demo-linux', 'demo-mac'])
    // Already enrolled, under any name: not offered again.
    expect(suggestWorkerNames(st, [{ nodeId: 'n-mac', name: 'helperbot-box' }])).toEqual(['demo-linux'])
    expect(suggestWorkerNames(null, [])).toEqual([])
  })
  test('one candidate is the default; several leave the box empty', () => {
    expect(defaultWorkerName(['demo-mac'])).toBe('demo-mac')
    expect(defaultWorkerName(['demo-mac', 'demo-linux'])).toBe('')
    expect(defaultWorkerName([])).toBe('')
  })
  test('discovery keeps Tailscale\'s node id', () => {
    const nodes = parseTailscaleStatus({ Self: { ID: 'n-host', HostName: 'demo-host', DNSName: 'demo-host.example.ts.net.', TailscaleIPs: ['100.64.0.1'], OS: 'macOS' } })
    expect(nodes[0]?.nodeId).toBe('n-host')
  })
})

describe('worker invite with no name (CLI)', () => {
  const dirs: string[] = []
  afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
  const run = async (peers: TailnetNode[]) => {
    const home = await mkdtemp(join(tmpdir(), 'sya-wname-'))
    dirs.push(home)
    const tailnet: Tailnet = { whois: async () => null, status: async () => ({ self, peers }) }
    const out: string[] = []
    const code = await runWorkerCli(['invite'], { home, tailnet, ownerCheck: async () => null, write: s => out.push(s), env: {} })
    return { code, out: out.join('') }
  }
  test('one computer to name: it is used, and said', async () => {
    const r = await run([node('demo-linux', 'n-lin')])
    expect(r.out).toContain('Naming the worker after its computer: demo-linux')
  })
  test('several: usage plus their names, nothing chosen for the owner', async () => {
    const r = await run([node('demo-linux', 'n-lin'), node('demo-mac', 'n-mac')])
    expect(r.code).toBe(1)
    expect(r.out).toContain('demo-linux, demo-mac')
    expect(r.out).not.toContain('Naming the worker')
  })
})

describe('Computers page: one card per machine', () => {
  test('the same node is ONE card, the worker rides on it, its own name shows as an alias', () => {
    const p = peer('demo-linux', 'n-lin')
    const w = worker('helperbot-box', 'n-lin')
    const m = mergeWorkers([peer('demo-host', 'n-host'), p], [w])
    expect(m.computers.map(c => c.worker?.name)).toEqual([undefined, 'helperbot-box'])
    expect(m.loose).toEqual([])
    expect(workerAlias(p, w)).toBe('helperbot-box')
    expect(workerAlias(p, worker('demo-linux', 'n-lin'))).toBeNull()
  })
  test('the same NAME on a different node is two cards', () => {
    const m = mergeWorkers([peer('demo-linux', 'n-lin')], [worker('demo-linux', 'n-other')])
    expect(m.computers[0]!.worker).toBeUndefined()
    expect(m.loose.map(w => w.name)).toEqual(['demo-linux'])
  })
  test('no id on either side: never merged, even with equal names', () => {
    const m = mergeWorkers([peer('demo-linux')], [worker('demo-linux')])
    expect(m.computers[0]!.worker).toBeUndefined()
    expect(m.loose).toHaveLength(1)
  })
})
