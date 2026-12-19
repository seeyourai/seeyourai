// THE AGENT PACKAGE CARRIES RECENT MESSAGES, AND `job package --check` PROVES IT COMPLETE.
// Invented agents (helperbot) in temp homes, an injected clock. `bun test` from the repo root only.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgentPackage, composeSystemPrompt, packageView, JOB_TOOL_NAMES } from '../src/lib/jobs/agent-package.ts'
import { readTarGz } from '../src/lib/jobs/package-tar.ts'
import { gatherRecentMessages, RECENT_MESSAGES, stateFor } from '../src/commands/recent-messages.ts'
import { checkAgentPackage, runPackageCheck } from '../src/commands/package-check.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { instanceHeader } from '../src/lib/jobs/instance.ts'
import { threadPath } from '../src/commands/chat.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const LIM = { maxCompressed: 1 << 22, maxBytes: 1 << 23, maxFiles: 400 }
const NOW = Date.parse('2026-12-15T12:00:00Z')
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString()

/** A home with one agent (helperbot): instructions, one skill, two linked notes, and a thread per spec. */
async function setup(threads: Record<string, object[]> = {}, o: { notes?: boolean; skill?: boolean; instructions?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'pkg-msgs-')); dirs.push(home)
  const dir = join(home, 'brain', 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\n`)
  if (o.instructions !== false) await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\n\nYou water the demo garden.\n')
  if (o.skill !== false) { await mkdir(join(dir, '.claude', 'skills', 'watering'), { recursive: true }); await writeFile(join(dir, '.claude', 'skills', 'watering', 'SKILL.md'), '---\nname: watering\ndescription: Water the beds\n---\nWater at dawn.\n') }
  if (o.notes !== false) {
    await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [Beds](beds.md): bed layout\n- [Hose](hose.md): hose spot\n')
    await writeFile(join(dir, 'memory', 'beds.md'), '---\nname: beds\ndescription: bed layout\n---\nThree beds.\n')
    await writeFile(join(dir, 'memory', 'hose.md'), '---\nname: hose\ndescription: hose spot\n---\nBy the shed.\n')
  }
  for (const [id, lines] of Object.entries(threads)) {
    await mkdir(join(threadPath(home, 'helperbot', id), '..'), { recursive: true })
    await writeFile(threadPath(home, 'helperbot', id), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  }
  return { home, dir }
}
const m = (id: string, h: number, text: string, direction: 'in' | 'out' = 'in', extra: object = {}) => ({ id, direction, text, ts: ago(h), ...extra })

describe('gathering recent messages', () => {
  test('the started-from thread gives its last 20; the 3 newest other threads give their last 5; oldest first inside', async () => {
    const mk = (n: number, base: number) => Array.from({ length: n }, (_, i) => m(`${base}-${i}`, base + (n - i) * 0.1, `msg ${base}-${i}`))
    const { home } = await setup({ main: mk(30, 50), a: mk(8, 10), b: mk(8, 20), c: mk(8, 30), d: mk(8, 40) })
    const r = await gatherRecentMessages(home, 'helperbot', { fromThread: 'main' })
    expect(r.threads).toBe(4)
    expect(r.count).toBe(20 + 5 * 3)
    const main = r.files.find(f => f.path === 'messages/main.md')!.text
    expect(main).toContain('msg 50-29')
    expect(main).not.toContain('msg 50-9\n')
    expect(main.indexOf('msg 50-10')).toBeLessThan(main.indexOf('msg 50-29'))
    expect(r.files.map(f => f.path)).not.toContain('messages/d.md')
  })
  test('with no thread named, the newest thread is the main one', async () => {
    const { home } = await setup({ old: [m('a', 40, 'older')], fresh: Array.from({ length: 25 }, (_, i) => m(`f${i}`, 25 - i, `fresh ${i}`)) })
    const r = await gatherRecentMessages(home, 'helperbot')
    expect(r.files.find(f => f.path === 'messages/fresh.md')!.text.match(/^- /gm)!.length).toBe(20)
  })
  test('private threads, other people\'s messages, side talk and secrets stay out; attachments are names only', async () => {
    const secret = `token ${'ghp_'}${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`
    const { home } = await setup({
      main: [m('a', 5, 'hello'), m('b', 4, 'side note', 'out', { side: 'note' }), m('c', 3, secret), m('d', 2, '[attached image: /home/demo/pics/bed.png | bed.png]')],
      'private-diary': [m('e', 1, 'dear diary')],
      guests: [m('f', 1, 'hi from a guest', 'in', { role: 'member', person: 'Alex' })],
    })
    const r = await gatherRecentMessages(home, 'helperbot', { fromThread: 'main' })
    const all = r.files.map(f => f.text).join('\n')
    expect(r.files.map(f => f.path)).toEqual(['messages/main.md'])
    expect(r.privateThreads).toBe(2)
    expect(all).toContain('hello')
    expect(all).not.toContain('side note')
    expect(all).not.toContain('ghp_')
    expect(all).not.toContain('dear diary')
    expect(all).not.toContain('guest')
    expect(all).toContain('[attached image: bed.png]')
    expect(all).not.toContain('/home/demo/')
  })
  test('the byte and message caps keep the NEWEST', async () => {
    const { home } = await setup({ main: Array.from({ length: 20 }, (_, i) => m(`x${i}`, 20 - i, `message number ${i}`)) })
    const r = await gatherRecentMessages(home, 'helperbot', { fromThread: 'main', maxMessages: 5 })
    expect(r.count).toBe(5)
    expect(r.dropped).toBe(15)
    expect(r.files[0]!.text).toContain('message number 19')
    expect(r.files[0]!.text).not.toContain('message number 0\n')
    expect(RECENT_MESSAGES).toMatchObject({ fromThread: 20, otherThreads: 3, perOther: 5, maxBytes: 1024 * 1024, maxMessages: 2000 })
  })
  test('the thread a clone started from is carried even when its name looks private', async () => {
    const { home } = await setup({ 'private-plan': [m('a', 1, 'mine')], main: [m('c', 2, 'other')] })
    const r = await gatherRecentMessages(home, 'helperbot', { fromThread: 'private-plan' })
    expect(r.files.map(f => f.path).sort()).toEqual(['messages/main.md', 'messages/private-plan.md'])
  })
  test('no threads: nothing, no error', async () => {
    const { home } = await setup()
    expect(await gatherRecentMessages(home, 'helperbot')).toMatchObject({ count: 0, threads: 0, files: [] })
  })
})

describe('state.md', () => {
  test('what the parent wrote goes in, 15 lines at most', async () => {
    const { dir } = await setup()
    const text = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    const s = await stateFor(dir, text)
    expect(s.text!.split('\n').filter(Boolean)).toHaveLength(15)
    const built = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-1', now: NOW, state: s.text! })
    const entries = readTarGz(built.gz, LIM)
    expect(entries.find(e => e.path === 'state.md')!.data.toString()).toContain('line 14')
    expect(composeSystemPrompt(entries, '/pkg')).toContain('/pkg/state.md')
  })
  test('without one, the newest handoff or state note; else a line saying none', async () => {
    const { dir } = await setup()
    expect((await stateFor(dir)).line).toContain('none')
    await writeFile(join(dir, 'memory', 'restart-handoff-1.md'), '---\nname: h\n---\nWe are watering.\nBeds first.\n')
    const s = await stateFor(dir)
    expect(s.text).toContain('We are watering.')
    expect(s.line).toContain('handoff')
  })
})

describe('in the package', () => {
  test('files are in the tarball, listed, and the line prints', async () => {
    const { home, dir } = await setup({ main: [m('a', 2, 'water the ferns')] })
    const messages = await gatherRecentMessages(home, 'helperbot')
    const built = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-1', now: NOW, tools: JOB_TOOL_NAMES, messages })
    const files = readTarGz(built.gz, LIM).map(e => e.path)
    expect(files).toContain('messages/main.md')
    expect(built.parts.find(p => p.path === 'messages/main.md')?.part).toBe('messages')
    const view = packageView(built)
    expect(view.text).toContain('Messages: 1 from 1 thread')
    expect(view.messages).toEqual({ count: 1, threads: 1 })
    expect(composeSystemPrompt(readTarGz(built.gz, LIM), '/pkg')).toContain('/pkg/messages/<thread>.md')
  })
  test('no messages gathered: no line, no files', async () => {
    const { dir } = await setup()
    const built = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-1', now: NOW })
    expect(packageView(built).text).not.toContain('Messages:')
  })
  test('a local clone\'s brief says how to read more, read-only', () => {
    const h = instanceHeader({ id: 'i-1', agent: 'helperbot', task: 'water', base: 'abc', address: 'helperbot+i-1' } as never)
    expect(h).toContain('seeyourai chat helperbot --threads')
    expect(h).toContain('seeyourai chat helperbot --thread <id> --limit 100')
    expect(h).toContain('Both only read')
  })
})

describe('--check', () => {
  test('a complete agent passes and prints each part', async () => {
    const { home, dir } = await setup({ main: [m('a', 2, 'water the ferns')] })
    const r = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(r.problems).toEqual([])
    expect(r.lines).toContain('Skills: 1 of 1 on disk')
    expect(r.lines).toContain('Memory: 2 of 2 reachable notes (2 on disk)')
    expect(r.lines).toContain('Messages: 1 from 1 thread')
  })
  test('missing instructions, an unreachable note, and no skills each fail loudly', async () => {
    const { home, dir } = await setup({}, { instructions: false })
    await writeFile(join(dir, 'memory', 'orphan.md'), '---\nname: orphan\n---\nNobody links me.\n')
    const r = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(r.ok).toBe(false)
    expect(r.problems.join('\n')).toContain('no CLAUDE.md or AGENTS.md')
  })
  test('a note on disk that no index links fails', async () => {
    const { home, dir } = await setup({}, { notes: false })
    await writeFile(join(dir, 'memory', 'orphan.md'), '---\nname: orphan\n---\nNobody links me.\n')
    const r = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(r.ok).toBe(false)
    expect(r.problems.join('\n')).toMatch(/memory notes are on disk but none is reachable|carries none/i)
  })
  test('a built-in skill linked in from the runtime is not required in the package', async () => {
    const { home, dir } = await setup({ main: [m('a', 2, 'hi')] })
    const builtIn = join(home, 'runtime', 'current', '.agents', 'skills', 'tidy-up')
    await mkdir(builtIn, { recursive: true })
    await writeFile(join(builtIn, 'SKILL.md'), '---\nname: tidy-up\ndescription: built in\n---\nTidy.\n')
    await symlink(builtIn, join(dir, '.claude', 'skills', 'tidy-up'))
    const r = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(r.problems).toEqual([])
    expect(r.lines).toContain('Skills: 1 of 1 on disk')
  })
  test('recent threads that are all private are not a failure', async () => {
    const { home, dir } = await setup({ 'private-x': [m('a', 1, 'secret plans')] })
    const r = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(r.problems).toEqual([])
  })
  test('the CLI runs it locally: exit 0 when complete, 1 when not, one agent or all', async () => {
    const ok = await setup({ main: [m('a', 2, 'hi')] })
    const out: string[] = []
    const deps = (home: string) => ({ home, port: 0, env: {}, cwd: home, write: (s: string) => { out.push(s) }, now: () => NOW })
    const code = await runJobCli(['package', '--check'], deps(ok.home))
    expect(out.join('')).toContain('helperbot: OK')
    expect(code).toBe(0)
    expect(out.join('')).toContain('helperbot: OK')
    expect(out.join('')).toContain('All 1 package complete.')
    const bad = await setup({}, { instructions: false, skill: false })
    out.length = 0
    expect(await runJobCli(['package', 'helperbot', '--check'], deps(bad.home))).toBe(1)
    expect(out.join('')).toContain('FAIL')
    expect((await runPackageCheck(ok.home, 'ghost', NOW)).ok).toBe(false)
  })
})
