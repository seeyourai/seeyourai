// The real dashboard on a made-up machine, for the capacity pictures (bun run media capacity) and the memory
// measurement (footprint.ts): example bots, their transcript trees and a plan-meter reading,
// all in a temp folder, served by startDaemon in this process with every outside call stubbed.
//
// Run it only in a process started with stageEnv(): HOME, PATH and SEEYOURAI_HOME all point
// into the temp folder, so no real home, bot, service or credential is reachable.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeExampleSession, type ExampleAgent } from './example-tree.ts'

/** The moment the pictures are taken: a Wednesday afternoon, UTC. */
export const NOW = Date.parse('2026-12-02T14:53:00Z')
const MIN = 60_000
const H = 60 * MIN

export interface StagePaths {
  root: string
  home: string
  botsDir: string
  /** What CLAUDE_CONFIG_DIR is: transcripts are under its projects/. */
  claude: string
}

export const stagePaths = (root: string): StagePaths => ({
  root,
  home: join(root, 'home', '.seeyourai'),
  botsDir: join(root, 'home', 'bots'),
  claude: join(root, 'home', '.claude'),
})

/** The environment a stage process runs in, built from nothing. */
export function stageEnv(p: StagePaths, extra: Record<string, string> = {}): Record<string, string> {
  return {
    HOME: join(p.root, 'home'), USER: 'demo', LOGNAME: 'demo', SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TZ: 'UTC',
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
    SEEYOURAI_HOME: p.home, SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off',
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: p.home,
    TMUX_TMPDIR: join(p.root, 'tmux'), CLAUDE_CONFIG_DIR: p.claude,
    ...extra,
  }
}

/** Make a bot folder (a folder with schedules/ is a bot) and return it. */
function bot(p: StagePaths, name: string): string {
  const dir = join(p.botsDir, name)
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
  return dir
}

const work = (turns: number) => ({ turns, usage: { input: 6, output: 1_800, cacheRead: 52_000, cacheWrite: 4_200 } })
const look = (turns: number) => ({ turns, usage: { input: 4, output: 600, cacheRead: 21_000, cacheWrite: 2_500 } })

/** The example machine: three bots, one in the middle of a batch. Returns the bots that are running. */
export function writeExampleFleet(p: StagePaths, now = NOW): string[] {
  const projects = join(p.claude, 'projects')
  // helperbot: a lead on fable fans a batch out to opus builders, a sonnet reviewer, and
  // their own helpers two and three levels down.
  const helper: ExampleAgent[] = [
    { id: 'a1b2c3d4e5f60001', model: 'claude-opus-5', description: 'Build the settings page', startAgo: 52 * MIN, runMs: 0, running: true, ...work(30) },
    { id: 'a1b2c3d4e5f60002', model: 'claude-opus-5', description: 'Write tests for the config parser', startAgo: 50 * MIN, runMs: 0, running: true, ...work(24) },
    { id: 'a1b2c3d4e5f60003', model: 'claude-opus-5', description: 'Port the export command', startAgo: 48 * MIN, runMs: 31 * MIN, ...work(22) },
    { id: 'a1b2c3d4e5f60004', model: 'claude-haiku-4-5', type: 'Explore', parent: 'a1b2c3d4e5f60003', description: 'Find every caller of exportRows', startAgo: 46 * MIN, runMs: 4 * MIN, ...look(8) },
    { id: 'a1b2c3d4e5f60005', model: 'claude-haiku-4-5', type: 'Explore', parent: 'a1b2c3d4e5f60003', description: 'List the export formats in the docs', startAgo: 45 * MIN, runMs: 3 * MIN, ...look(6) },
    { id: 'a1b2c3d4e5f60006', model: 'claude-opus-5', description: 'Fix the flaky date test', startAgo: 40 * MIN, runMs: 18 * MIN, ...work(14) },
    { id: 'a1b2c3d4e5f60007', model: 'claude-sonnet-5', description: 'Review the batch as it lands', startAgo: 30 * MIN, runMs: 0, running: true, ...look(16) },
    { id: 'a1b2c3d4e5f60008', model: 'claude-opus-5', parent: 'a1b2c3d4e5f60007', description: 'Rework the settings form validation', startAgo: 20 * MIN, runMs: 0, running: true, ...work(12) },
    { id: 'a1b2c3d4e5f60009', model: 'claude-haiku-4-5', type: 'Explore', parent: 'a1b2c3d4e5f60008', description: 'Find the form helpers', startAgo: 6 * MIN, runMs: 0, running: true, ...look(3) },
    { id: 'a1b2c3d4e5f60010', model: 'claude-opus-5', description: 'Draft the release notes', startAgo: 3 * H, runMs: 25 * MIN, ...work(10) },
  ]
  writeExampleSession({ root: projects, botDir: bot(p, 'helperbot'), session: '7c1e9a40-5d2b-4f6e-9a31-0b8d2c4e6f10', leadModel: 'claude-fable-5', agents: helper, now })

  // notesbot: a quieter day, two lookups this morning.
  writeExampleSession({
    root: projects, botDir: bot(p, 'notesbot'), session: '2f8d4b61-a0c3-4e97-8b25-c6e1d3f9a742', leadModel: 'claude-opus-5', now, agents: [
      { id: 'b1b2c3d4e5f60001', model: 'claude-sonnet-5', type: 'Explore', description: 'Summarise last week of notes', startAgo: 5 * H, runMs: 7 * MIN, ...look(9) },
      { id: 'b1b2c3d4e5f60002', model: 'claude-sonnet-5', type: 'Explore', description: 'Find the open questions', startAgo: 4 * H, runMs: 5 * MIN, ...look(7) },
    ],
  })

  // buildbot: stopped; one agent earlier today.
  writeExampleSession({
    root: projects, botDir: bot(p, 'buildbot'), session: '9a3c5e72-1b4d-4c8f-a6e0-d2f7b9c1e358', leadModel: 'claude-sonnet-5', now, agents: [
      { id: 'c1b2c3d4e5f60001', model: 'claude-opus-5', description: 'Bump the toolchain and fix the build', startAgo: 7 * H, runMs: 40 * MIN, ...work(26) },
    ],
  })

  // The plan meter as a bot session last left it.
  mkdirSync(join(p.home, 'cache'), { recursive: true })
  writeFileSync(join(p.home, 'cache', 'plan-limits.json'), JSON.stringify({
    fiveHour: { pct: 38, resetsAt: new Date(now + 2 * H).toISOString() },
    sevenDay: { pct: 61, resetsAt: new Date(now + 3 * 24 * H).toISOString() },
    limits: [{ kind: 'weekly_scoped', group: 'weekly', pct: 74, severity: 'warning', resetsAt: null, model: 'Fable', active: false }],
    tightest: null, extraUsage: null, plan: 'Max 20x', planSource: 'live',
    fetchedAt: new Date(now - 4 * MIN).toISOString(), ageSeconds: 0, source: 'live', stale: false,
  }))
  writeFileSync(join(p.home, 'cache', 'agy-limits.json'), JSON.stringify({
    limits: [
      { group: 'Gemini Models', window: 'Weekly Limit Remaining', windowLabel: '7-day', pct: 40, remainingPct: 60, resetsAt: new Date(now + 4 * 24 * H).toISOString() },
      { group: 'Gemini Models', window: 'Five Hour Limit Remaining', windowLabel: '5-hour', pct: 5, remainingPct: 95, resetsAt: new Date(now + 3 * H).toISOString() },
      { group: 'Claude and GPT models', window: 'Weekly Limit Remaining', windowLabel: '7-day', pct: 0, remainingPct: 100, resetsAt: null },
    ],
    fetchedAt: new Date(now - 4 * MIN).toISOString(), ageSeconds: 0, source: 'live', stale: false,
  }))
  writeFileSync(join(p.home, 'cache', 'grok-limits.json'), JSON.stringify({
    limits: [
      { group: 'SuperGrok', window: 'Monthly', windowLabel: 'Monthly', pct: 28, remainingPct: 72, resetsAt: new Date(now + 12 * 24 * H).toISOString() },
    ],
    fetchedAt: new Date(now - 4 * MIN).toISOString(), ageSeconds: 0, source: 'live', stale: false,
  }))
  return ['helperbot', 'notesbot']
}

/** startDaemon on the stage, in this process. Nothing it can reach is real. */
export async function startStageDaemon(p: StagePaths, running: string[], port: number) {
  const { startDaemon } = await import('../../src/commands/daemon.ts')
  const live = new Set(running)
  const voice = {
    config: {}, pending: 0,
    availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), close: async () => {},
  }
  return startDaemon({
    port, hostname: '127.0.0.1', botsDir: p.botsDir, seeyouraiHome: p.home, hasSession: async (s: string) => live.has(s),
    version: 'example', startedOn: null, tlsAutoRenew: false, appApiPort: null, ownerName: null, peerAccess: {},
    loginOnly: { cidrs: [], invalid: [] }, remotePeers: async () => [], remoteFetch: async () => new Response('', { status: 404 }),
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    verifyHost: async () => null, voice,
  } as unknown as Parameters<typeof startDaemon>[0])
}

/** A free loopback port. */
export function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const port = s.port!
  s.stop(true)
  return port
}
