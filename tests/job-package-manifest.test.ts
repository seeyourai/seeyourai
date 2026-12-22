// A job keeps a list of what its agent package carried (names and sizes, never text): stored when the job is made,
// shown by `job status` and the run detail, absent (and said so) on old records, and cut to a small size.
// Everything is invented (helperbot, demo notes), in temp folders.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { buildAgentPackage, unlockForRemoval } from '../src/link/agent-package.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { newJob } from '../src/workers/job-store.ts'
import { capManifest, jobManifestOf, MANIFEST_MAX_BYTES } from '../src/workers/package-manifest.ts'
import { type JobManifest } from '../src/link/package-view-types.ts'
import type { JobFull } from '../src/workers/run-record.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) { await unlockForRemoval(d).catch(() => {}); await rm(d, { recursive: true, force: true }) } })

const NOW = 1_800_000_000_000
const SECRET_TEXT = 'ZUCCHINI-SECRET-BODY-TEXT'
const note = (name: string, extra = '') => `---\nname: ${name}\ndescription: about ${name}\n${extra}---\n${SECRET_TEXT}\n`

async function agentDir() {
  const root = await mkdtemp(join(tmpdir(), 'syai-manifest-'))
  temps.push(root)
  const dir = join(root, 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await mkdir(join(dir, '.claude', 'skills', 'garden-log'), { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\n${SECRET_TEXT}\n@memory/MEMORY.md\n`)
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [tomatoes](tomato-plan.md)\n- [beans](bean-plan.md)\n')
  await writeFile(join(dir, 'memory', 'tomato-plan.md'), note('tomato plan'))
  await writeFile(join(dir, 'memory', 'bean-plan.md'), note('bean plan'))
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), `---\nname: garden-log\ndescription: log the garden\n---\n${SECRET_TEXT}\n`)
  await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { weather: { command: 'x', env: { API_KEY: 'sk-demo-not-a-real-key-123456' } } } }))
  return { id: 'helperbot', name: 'helperbot', dir }
}

async function made() {
  const agent = await agentDir()
  const home = await mkdtemp(join(tmpdir(), 'syai-manifest-home-'))
  temps.push(home)
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async () => agent.dir, localEnabled: async () => true, log: () => {} })
  const r = await jobs.create({ worker: LOCAL_WORKER, prompt: 'water the plants', buildPackage: id => buildAgentPackage(agent, undefined, [], { jobId: id, now: NOW }) })
  if (!r.ok) throw new Error(r.error)
  return { job: (await jobs.get(r.job.id))!, agent }
}

describe('the manifest stored on a job', () => {
  test('it has the right counts and sizes, MCP names only, and no file text or env values', async () => {
    const { job } = await made()
    const m = job.package!.manifest!
    expect(m.counts.instructions).toBeGreaterThanOrEqual(1)
    expect(m.counts.skills).toBe(1)
    expect(m.counts.memory).toBe(3)
    expect(m.counts.mcp).toBe(1)
    expect(m.mcpServers).toEqual(['weather'])
    expect(m.files.filter(f => f.part === 'memory').map(f => f.path).sort()).toEqual(['memory/MEMORY.md', 'memory/bean-plan.md', 'memory/tomato-plan.md'])
    expect(m.files.every(f => f.bytes > 0)).toBe(true)
    expect(m.bytes).toBe(job.package!.bytes)
    const json = JSON.stringify(job.package)
    expect(json).not.toContain(SECRET_TEXT)
    expect(json).not.toContain('sk-demo-not-a-real-key')
    expect(json).not.toContain('API_KEY')
  })
  test('it records the notes left out and the warnings', () => {
    const m = jobManifestOf({ parts: [{ path: 'AGENTS.md', part: 'instructions', bytes: 10 }], warnings: ["skill 'big-one' was left out: over the size limit", 'memory/x.md was cut'], mcpServers: [], record: { bytes: 10 } })
    expect(m.leftOut).toEqual([{ name: 'big-one', why: 'over the size limit' }])
    expect(m.warnings).toHaveLength(2)
    expect(m.omitted).toBeUndefined()
  })
  test('the size cap holds and says how many entries were left out', () => {
    const files = Array.from({ length: 2000 }, (_, i) => ({ path: `memory/note-${i}-${'x'.repeat(60)}.md`, part: 'memory' as const, bytes: 1000 + i }))
    const m = jobManifestOf({ parts: files, warnings: Array.from({ length: 200 }, (_, i) => `warning ${i} ${'y'.repeat(250)}`), mcpServers: [], record: { bytes: 5_000_000 } })
    expect(new TextEncoder().encode(JSON.stringify(m)).length).toBeLessThanOrEqual(MANIFEST_MAX_BYTES)
    expect(m.counts.memory).toBe(2000)
    expect(m.omitted!.files + m.files.length).toBe(2000)
    expect(m.omitted!.files).toBeGreaterThan(0)
    const small: JobManifest = { files: [], counts: { instructions: 0, skills: 0, memory: 0, mcp: 0 }, mcpServers: [], warnings: [], leftOut: [], bytes: 0 }
    expect(capManifest(small).omitted).toBeUndefined()
  })
})

describe('job status', () => {
  const run = async (args: string[], job: unknown) => {
    const out: string[] = []
    const fetch = async (url: string) => (new URL(url).pathname === '/api/jobs/j-abc123' ? Response.json({ job }) : Response.json({ error: 'no' }, { status: 404 }))
    const code = await runJobCli(args, { home: '/h', port: 1, env: {}, cwd: '/', write: s => { out.push(s) }, owner: async () => 'ours' as const, fetch, tz: 'America/New_York', now: () => NOW, waitS: 0 })
    return { code, text: out.join('') }
  }
  test('prints a package: section with counts, size, warnings and left-out notes; --json adds the manifest', async () => {
    const m = jobManifestOf({ parts: [{ path: 'AGENTS.md', part: 'instructions', bytes: 2048 }, { path: 'skills/garden-log/SKILL.md', part: 'skills', bytes: 100 }, { path: 'memory/tomato-plan.md', part: 'memory', bytes: 300 }], warnings: ["skill 'big-one' was left out: over the size limit", 'memory/x.md was cut'], mcpServers: ['weather'], record: { bytes: 2448 } })
    const job = { ...newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x' }, NOW), package: { sha256: 'a'.repeat(64), files: 4, bytes: 2448, manifest: m } }
    const s = await run(['status', 'j-abc123'], job)
    expect(s.text).toContain('package: 1 instruction file, 1 skill, 1 memory note, 1 MCP server; 3 files, 2.4 KB in all')
    expect(s.text).toContain('warning: memory/x.md was cut')
    expect(s.text).toContain('left out: big-one: over the size limit')
    expect(s.text).not.toContain('"files"')
    const j = await run(['status', 'j-abc123', '--json'], job)
    expect(j.text).toContain('"path": "memory/tomato-plan.md"')
    expect(j.text).toContain('"mcpServers"')
  })
  test('an old record with no manifest still works and says so', async () => {
    const job = { ...newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x' }, NOW), package: { sha256: 'b'.repeat(64), files: 3, bytes: 900 } }
    const s = await run(['status', 'j-abc123', '--json'], job)
    expect(s.code).toBe(0)
    expect(s.text).toContain("package: details weren't recorded for this job")
    const none = await run(['status', 'j-abc123'], newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x' }, NOW))
    expect(none.text).not.toContain('package:')
  })
})

describe('on the job\'s page', () => {
  const { JobPageView } = require('../src/ui/components/JobPage.tsx') as { JobPageView: (p: Record<string, unknown>) => ReactElement }
  const base: JobFull = { id: 'j-aa11bb', worker: 'demo-linux', status: 'done', outcome: 'done', createdAt: NOW - 600_000, endedAt: NOW - 1000, agent: 'helperbot', runner: 'claude-code', billing: 'plan' }
  const manifest = jobManifestOf({ parts: [{ path: 'AGENTS.md', part: 'instructions', bytes: 2048 }, { path: 'skills/garden-log/SKILL.md', part: 'skills', bytes: 100 }, { path: 'memory/tomato-plan.md', part: 'memory', bytes: 300 }], warnings: ["skill 'big-one' was left out: over the size limit"], mcpServers: ['weather'], record: { bytes: 2448 } })
  test('one closed line: no names, no warnings, no counts until it is opened', () => {
    const html = renderToStaticMarkup(h(JobPageView, { job: { ...base, package: { sha256: 'a'.repeat(64), files: 4, bytes: 2448, manifest } }, events: [], actions: {}, view: 'chat', onView: () => {}, now: NOW }))
    expect(html).toContain('What it was given')
    for (const no of ['tomato-plan', 'AGENTS.md', 'big-one', 'weather', '1 skill', 'bot-package']) expect(html).not.toContain(no)
  })
  test('the list behind the second tap is the Package components, with no text to open and no command to type', () => {
    const { PackageBody } = require('../src/ui/components/BotPackage.tsx') as { PackageBody: (p: Record<string, unknown>) => ReactElement }
    const { manifestView } = require('../src/workers/view.ts') as { manifestView: (p: object) => object }
    const html = renderToStaticMarkup(h(PackageBody, { v: manifestView({ sha256: 'a'.repeat(64), files: 4, bytes: 2448, manifest }), title: 'What this job was given' }))
    for (const has of ['memory/tomato-plan.md', 'big-one', 'weather']) expect(html).toContain(has)
    for (const no of ['package-file-text', '--memory']) expect(html).not.toContain(no)
  })
})
