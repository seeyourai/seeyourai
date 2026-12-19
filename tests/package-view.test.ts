// The Package view's route (GET /api/jobs/package): owner only, the same package the packer builds (and the CLI prints),
// every file's text from the archive that would be sent, nothing secret in the body. All invented, in temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { buildAgentPackage, JOB_TOOL_NAMES, describePackage, packageView, sha256 } from '../src/lib/jobs/agent-package.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const NOW = 1_800_000_000_000
const FAKE_KEY = `${'sk-ant-'}${'b'.repeat(30)}`

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-pkgview-'))
  temps.push(home)
  const dir = join(home, 'agents', 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await mkdir(join(dir, '.claude', 'skills', 'garden-log'), { recursive: true })
  await mkdir(join(dir, '.claude', 'skills', 'broken'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(join(home, 'agents', 'shared', 'memory'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\nI help with the demo garden.\n')
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [how](how-it-works.md)\n')
  await writeFile(join(dir, 'memory', 'how-it-works.md'), '---\nname: how it works\ndescription: about it\npackage: always\n---\nBody.\n')
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), '---\nname: garden-log\ndescription: log the garden\nhooks:\n  PreToolUse: x\nallowed-tools: Bash\n---\nWrite a line.\n')
  await writeFile(join(dir, '.claude', 'skills', 'broken', 'SKILL.md'), '---\nname: [unclosed\n---\nx\n')
  await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: '/usr/bin/demo-server', args: ['--token', FAKE_KEY], env: { DEMO_TOKEN: FAKE_KEY } } } }))
  await writeFile(join(home, 'agents', 'shared', 'memory', 'MEMORY.md'), '# Shared\n- [House style](house-style.md): how we write\n')
  await writeFile(join(home, 'agents', 'shared', 'memory', 'house-style.md'), '---\nname: house style\ndescription: x\n---\nBe plain.\n')
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? dir : null), localEnabled: async () => false })
  const get = async (query: string, ctx: Record<string, unknown>) => {
    const req = new Request(`http://x/api/jobs/package?${query}`)
    const res = (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW }))!
    return { status: res.status, text: await res.text() }
  }
  return { home, dir, get }
}

const owner = { access: 'full', via: 'session', signIn: true } as const

describe('GET /api/jobs/package', () => {
  test('owner only: a Full device that is not the owner, a signed-out browser and the perimeter are refused', async () => {
    const t = await setup()
    expect((await t.get('bot=helperbot', { access: 'full', via: 'session', signIn: true, scope: 'full' })).status).toBe(403)
    expect((await t.get('bot=helperbot', { access: 'full', via: 'session', signIn: false })).status).toBe(403)
    expect((await t.get('bot=helperbot', { access: 'full', via: 'perimeter' })).status).toBe(403)
    const ok = await t.get('bot=helperbot', owner)
    expect(ok.status).toBe(200)
  })

  test('the same as the packer: the CLI text, the sizes and the hashes; file text comes from the archive', async () => {
    const t = await setup()
    const built = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir: t.dir }, undefined, [], { jobId: 'j-preview', now: NOW, sharedMemoryDir: join(t.home, 'agents', 'shared', 'memory'), tools: JOB_TOOL_NAMES, messages: { files: [], count: 0, threads: 0 } })
    const body = JSON.parse((await t.get('bot=helperbot', owner)).text)
    expect(body.text).toBe(describePackage(built))
    expect(body.package).toEqual(built.record)
    expect(body).toEqual(JSON.parse(JSON.stringify(packageView(built, { content: true }))))
    const agents = body.files.find((f: { path: string }) => f.path === 'AGENTS.md')
    expect(agents.content).toContain('I help with the demo garden.')
    expect(sha256(Buffer.from(agents.content))).toBe(agents.sha256)
    expect(body.files.map((f: { path: string }) => f.path)).toEqual(built.parts.map(p => p.path))
  })

  test('skills carry their cleaned front matter and the warnings; a skill left out says why', async () => {
    const t = await setup()
    const body = JSON.parse((await t.get('bot=helperbot', owner)).text)
    const skill = body.skills.find((s: { name: string }) => s.name === 'garden-log')
    expect(skill.front).toEqual({ name: 'garden-log', description: 'log the garden' })
    expect(skill.notes.join('\n')).toContain("front matter key 'hooks' removed")
    expect(skill.notes.join('\n')).toContain("front matter key 'allowed-tools' removed")
    expect(body.leftOut).toEqual([{ name: 'broken', why: expect.stringContaining('front matter') }])
  })

  test('memory notes carry their name and description line; the indexes are not notes', async () => {
    const t = await setup()
    const body = JSON.parse((await t.get('bot=helperbot', owner)).text)
    expect(body.memoryNotes).toEqual([{ path: 'memory/how-it-works.md', name: 'how it works', description: 'about it' }])
    const withIndex = JSON.parse((await t.get('bot=helperbot&memory=shared%3Aindex', owner)).text)
    expect(withIndex.memoryNotes.map((n: { path: string }) => n.path)).toEqual(['memory/how-it-works.md'])
  })

  test('nothing secret in the body: the MCP list is the redacted one, and the shared index is opt-in', async () => {
    const t = await setup()
    const res = await t.get('bot=helperbot', owner)
    expect(res.text).not.toContain(FAKE_KEY)
    expect(res.text).not.toContain('--token')
    const body = JSON.parse(res.text)
    expect(body.mcpServers).toEqual(['web'])
    expect(body.hasSharedIndex).toBe(false)
    const withIndex = JSON.parse((await t.get('bot=helperbot&memory=shared%3Aindex', owner)).text)
    expect(withIndex.hasSharedIndex).toBe(true)
    expect(withIndex.files.map((f: { path: string }) => f.path)).toContain('memory/shared-MEMORY.md')
  })

  test('an unknown agent is a 404 and no agent is a 400', async () => {
    const t = await setup()
    expect((await t.get('bot=nobody', owner)).status).toBe(404)
    expect((await t.get('', owner)).status).toBe(400)
  })
})
