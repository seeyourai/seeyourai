// bun tools/capacity/footprint.ts [agents] [MB per agent] [lead MB]
//
// What /api/capacity costs the dashboard in memory (macOS: `footprint`, not RSS). Writes a
// made-up transcript tree to a temp folder (default 400 agent files of 1 MB each across four
// bots, and one 150 MB lead transcript that has to be read for stop notes), starts the real
// dashboard on it in a child process with a clean environment, asks for every window three
// times, and prints the daemon's footprint before, after the first round and after the last.
// The daemon has to stay under 0.5 GB whatever the transcripts weigh.

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { escapeCwd } from '../../src/lib/claude/transcript.ts'
import { writeExampleSession, type ExampleAgent } from './example-tree.ts'
import { freePort, stageEnv, stagePaths, startStageDaemon } from './stage.ts'

const MIN = 60_000

function footprint(pid: number): string {
  const r = Bun.spawnSync(['footprint', '-p', String(pid)], { stdout: 'pipe', stderr: 'pipe' })
  const text = r.stdout.toString()
  const now = /Footprint: ([\d.]+ [KMG]?B)/.exec(text)?.[1] ?? '?'
  const peak = /[Pp]eak[^:]*: ([\d.]+ [KMG]?B)/.exec(text)?.[1]
  return `footprint ${now}${peak ? `, peak ${peak}` : ''}`
}

if (process.argv[2] === '--serve') {
  const [root, port, agentsArg, mbArg, leadArg] = process.argv.slice(3)
  const p = stagePaths(root!)
  const now = Date.now()
  const nAgents = Number(agentsArg)
  const pad = Math.round((Number(mbArg) * 1024 * 1024) / 4) // four turns
  const bots = ['alphabot', 'betabot', 'gammabot', 'deltabot']
  for (const [bi, name] of bots.entries()) {
    const dir = join(p.botsDir, name)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    const agents: ExampleAgent[] = []
    for (let i = 0; i < nAgents / bots.length; i++) {
      const id = `a${bi}${String(i).padStart(15, '0')}`
      agents.push({
        id, model: i % 3 ? 'claude-opus-5' : 'claude-sonnet-5', parent: i >= 20 ? `a${bi}${String(i % 20).padStart(15, '0')}` : undefined,
        startAgo: (10 + (i % 300)) * MIN, runMs: i % 7 === 0 ? 0 : 5 * MIN, running: i % 7 === 0, turns: 4, padBytes: pad,
        usage: { input: 5, output: 900, cacheRead: 40_000, cacheWrite: 3_000 },
      })
    }
    const session = `${bi}0000000-0000-4000-8000-000000000000`
    writeExampleSession({ root: join(p.claude, 'projects'), botDir: dir, session, leadModel: 'claude-fable-5', agents, now })
    if (bi === 0 && Number(leadArg) > 0) {
      // A long-lived lead: mostly tool output, read only for its stop notes.
      const lead = join(p.claude, 'projects', escapeCwd(dir), `${session}.jsonl`)
      const chunk = (JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'y'.repeat(64 * 1024) }] }, timestamp: new Date(now - 2 * MIN).toISOString() }) + '\n').repeat(16)
      while (statSync(lead).size < Number(leadArg) * 1024 * 1024) appendFileSync(lead, chunk)
      utimesSync(lead, new Date(now - MIN), new Date(now - MIN))
    }
  }
  await startStageDaemon(p, bots, Number(port))
  Bun.gc(true)
  const out: string[] = [`daemon started          ${footprint(process.pid)}`]
  const base = `http://127.0.0.1:${port}`
  for (let round = 1; round <= 3; round++) {
    const t = performance.now()
    let agents = 0
    for (const w of ['now', 'hour', 'today', 'week']) {
      const c = await (await fetch(`${base}/api/capacity?window=${w}`)).json() as { totals: { agents: number } }
      agents = Math.max(agents, c.totals.agents)
    }
    out.push(`round ${round} (${agents} agents, ${Math.round(performance.now() - t)} ms)  ${footprint(process.pid)}`)
  }
  console.log(out.join('\n'))
  process.exit(0)
}

const [agents = '400', mb = '1', lead = '150'] = process.argv.slice(2)
const root = mkdtempSync(join(tmpdir(), 'syai-capacity-footprint-'))
try {
  const p = stagePaths(root)
  const child = Bun.spawn([process.execPath, import.meta.path, '--serve', root, String(freePort()), agents, mb, lead], {
    cwd: root, env: stageEnv(p, { SEEYOURAI_TLS_PORT: String(freePort()) }), stdout: 'pipe', stderr: 'pipe',
  })
  const code = await child.exited
  const text = await new Response(child.stdout).text()
  if (code !== 0) throw new Error(`the measurement failed:\n${await new Response(child.stderr).text()}`)
  console.log(`${agents} agent files × ${mb} MB, lead ${lead} MB\n${text}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
