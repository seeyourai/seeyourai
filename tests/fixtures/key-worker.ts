// A worker in a process of its own (tests/api-key-worker.test.ts): the real loop of `worker run`, joined to a primary on this computer.
// Its Agent SDK is fixtures/fake-key-sdk.ts. It prints each state of a job; killed, it leaves what a killed worker leaves.

import { AI_TOOLS } from '../../src/ai-setup/view.ts'
import { runWorker } from '../../src/workers/worker-agent.ts'

const { home, scratch, tmp, api, reports, primary, self } = JSON.parse(process.argv[2]!)
const nodes = [self, primary]
const now = Date.now()
/** What it says of itself: Claude Code is signed in, and its plan is used up. */
const info = {
  version: 'test', os: { platform: 'linux', release: '1', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 16e9, freeBytes: 8e9 }, disk: { totalBytes: 9e11, freeBytes: 5e11 }, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: now,
  aiSetup: { computer: 'x', readAt: new Date(now).toISOString(), tools: AI_TOOLS.map(id => id !== 'claude-code' ? { id, installed: null, signedIn: 'unknown', usage: null, models: [] }
    : { id, installed: { version: '2', path: '/usr/bin/claude' }, signedIn: { account: null, plan: 'max' }, usage: [{ group: 'All', window: '5h', windowLabel: '5 hours', pct: 100, remainingPct: 0, resetsAt: new Date(now + 3 * 3600_000).toISOString() }], models: [] }) },
}
const r = await runWorker({
  // Not every Bun takes the pinned certificate of a primary on this computer (workers.test.ts is about that): the address is enough here.
  fetch: ((url: string, init: RequestInit) => fetch(url, { ...init, tls: { rejectUnauthorized: false } } as RequestInit)) as never,
  home, userHome: scratch, botDirs: [], claudeBin: '/bin/true', tmpBase: tmp,
  tailnet: { whois: async ip => nodes.find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self, peers: [primary] }) },
  env: { PATH: process.env.PATH, HOME: scratch, ANTHROPIC_API_KEY: 'ambient-fake' },
  jobSdk: [process.execPath, `${import.meta.dir}/fake-key-sdk.ts`, api, reports],
  manage: { collectInfo: async () => info as never }, machine: async () => null, costBuckets: async () => ({}),
  jobSandbox: async () => ({ ok: true }), waitS: 1, log: l => console.log(l), onState: s => console.log(`state ${s.job} ${s.state}`),
})
console.log(JSON.stringify(r))
