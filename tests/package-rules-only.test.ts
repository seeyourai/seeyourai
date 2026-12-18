// A job run by another provider (Codex, Grok, Antigravity) gets the asking agent's RULES ONLY, as text at the head of its
// prompt: never the agent's instructions body, the owner profile, notes, messages or the card's notes. Invented names, temp folders.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { buildAgentPackage, JOB_TOOL_NAMES, PackageError, rulesTextFromPackage, unlockForRemoval, type PackageAgent } from '../src/lib/jobs/agent-package.ts'
import { ACT_THEN_TELL_RULE_TEXT, JOB_BASELINE_RULES_TEXT, LEARNING_RULE_TEXT, RULE_MARKER, SAFETY_RULE_TEXT } from '../src/lib/bot/managed-rules.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJob, type JobLink } from '../src/commands/worker-agent.ts'

const temps: string[] = []
const temp = async (tag: string) => {
  const d = await mkdtemp(join(tmpdir(), `syai-rules-${tag}-`))
  temps.push(d)
  return d
}
afterAll(async () => { for (const d of temps) { await unlockForRemoval(d).catch(() => {}); await rm(d, { recursive: true, force: true }) } })

const NOW = 1_800_000_000_000
const SECRET_MARKERS = {
  body: 'ZEBRA-INSTRUCTIONS-BODY-7731',
  profile: 'OWNER-PROFILE-MARMALADE-4410',
  note: 'MEMORY-NOTE-KUMQUAT-9902',
  message: 'RECENT-MESSAGE-PLATYPUS-5518',
  cardNote: 'CARD-HISTORY-WOMBAT-6620',
  state: 'STATE-LINE-AXOLOTL-3307',
  skill: 'SKILL-TEXT-NARWHAL-1184',
  learning: 'LEARNING-RULE-not-for-jobs',
}
const WORKER_MARKER = 'WORKER-STANDING-OTTER-2245'
const CARD_DESC = 'CARD-DESCRIPTION-HERON-8812'

/** helperbot, with every kind of thing a full package would carry, each holding a recognisable marker. */
async function makeAgent(): Promise<PackageAgent> {
  const root = await temp('agent')
  const dir = join(root, 'helperbot')
  for (const d of ['memory', 'jobs', join('.claude', 'rules'), join('.claude', 'skills', 'garden-log')]) await mkdir(join(dir, d), { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\n${SECRET_MARKERS.body}: the owner's chat id and hosts live here.\n`)
  await writeFile(join(dir, '.claude', 'rules', 'seeyourai-safety.md'), SAFETY_RULE_TEXT)
  await writeFile(join(dir, '.claude', 'rules', 'seeyourai-act-then-tell.md'), ACT_THEN_TELL_RULE_TEXT)
  await writeFile(join(dir, '.claude', 'rules', 'seeyourai-learning.md'), `${LEARNING_RULE_TEXT}\n${SECRET_MARKERS.learning}\n`)
  await writeFile(join(dir, '.claude', 'rules', 'seeyourai-about-you.md'), `${RULE_MARKER}\n\n# About your owner\n\n<owner-profile>\n${SECRET_MARKERS.profile}\n</owner-profile>\n`)
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), `---\nname: garden-log\ndescription: log\n---\n${SECRET_MARKERS.skill}\n`)
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [tomato plan](tomato-plan.md)\n')
  await writeFile(join(dir, 'memory', 'tomato-plan.md'), `---\nname: tomato plan\ndescription: plan\npackage: always\n---\n${SECRET_MARKERS.note}\n`)
  await writeFile(join(dir, 'jobs', 'WORKER.md'), `# Standing\n${WORKER_MARKER}: commit on the job branch.\n`)
  return { id: 'helperbot', name: 'helperbot', dir }
}

const card = {
  id: 'HELP-7', title: 'Plan the tomatoes', status: 'To Do', assignee: [], labels: [], dependencies: [], created: '', updated: '',
  description: `${CARD_DESC} See [[tomato-plan]].`, notes: '', acceptance: [],
  comments: [{ author: 'someone', created: '2026-01-01', body: SECRET_MARKERS.cardNote }],
} as never

const fullOpts = { now: NOW, tools: JOB_TOOL_NAMES, state: SECRET_MARKERS.state, messages: { files: [{ path: 'messages/t-1.md', text: `${SECRET_MARKERS.message}\n` }], count: 1, threads: 1 } }

const expectRulesOnly = (text: string, withCard = true) => {
  expect(text).toContain(JOB_BASELINE_RULES_TEXT.split('\n')[2]!) // the no-leak line, fixed by seeyourai
  expect(text).toContain('Never change applications without the owner\'s yes') // the agent's managed safety rule
  expect(text).toContain('# Act, then tell')
  expect(text).toContain(WORKER_MARKER)
  if (withCard) expect(text).toContain(CARD_DESC)
  for (const [what, m] of Object.entries(SECRET_MARKERS)) expect([what, text.includes(m)]).toEqual([what, false])
  expect(text).not.toContain('<owner-profile>')
}

describe('the rules-only package', () => {
  test('carries the header, the fixed rules, the managed rules, WORKER.md and the card without notes; nothing else', async () => {
    const agent = await makeAgent()
    const b = await buildAgentPackage(agent, card, [], { jobId: 'j-rules01', ...fullOpts, worker: 'demo-linux', primary: 'demo-host', rulesOnly: true })
    expect(b.manifest.rulesOnly).toBe(true)
    expect(b.parts.map(p => p.path).sort()).toEqual(['AGENTS.md', 'WORKER.md', 'card.md', 'manifest.json'])
    expect(b.mcpServers).toEqual([])
    const got = rulesTextFromPackage(b.gz, { sha256: b.record.sha256, jobId: 'j-rules01', now: NOW })
    expect(got.text.startsWith('> You are a job sent by helperbot, running a one-off task on a worker computer for helperbot')).toBe(true)
    expect(got.text).not.toContain('on demo-linux')
    expect(got.text).not.toContain('on demo-host')
    expect(got.text).not.toContain('`ask`')
    expect(got.text.endsWith('Your task:')).toBe(true)
    expectRulesOnly(got.text)
  })

  test('the same secret scan stops it', async () => {
    const agent = await makeAgent()
    await writeFile(join(agent.dir, 'jobs', 'WORKER.md'), `key: ${'sk-ant-'}${'a'.repeat(30)}\n`)
    const err = await buildAgentPackage(agent, card, [], { jobId: 'j-rules02', now: NOW, rulesOnly: true }).catch(e => e)
    expect(err).toBeInstanceOf(PackageError)
    expect(String(err.message)).toContain('WORKER.md')
    expect(String(err.message)).not.toContain('sk-ant-')
  })

  test('a full package is refused where rules only are expected; the Claude Code package is unchanged', async () => {
    const agent = await makeAgent()
    const full = await buildAgentPackage(agent, card, [], { jobId: 'j-rules03', ...fullOpts })
    expect(full.manifest.rulesOnly).toBeUndefined()
    expect(() => rulesTextFromPackage(full.gz, { sha256: full.record.sha256, jobId: 'j-rules03', now: NOW })).toThrow(/full one/)
    // The full package still has the agent's instructions body, its notes, messages, skills and the card's notes.
    const paths = full.parts.map(p => p.path)
    for (const p of ['AGENTS.md', 'memory/tomato-plan.md', 'messages/t-1.md', 'skills/garden-log/SKILL.md', 'state.md', 'card.md']) expect(paths).toContain(p)
  })
})

describe('end to end: the route builds it, the worker puts it at the head of a Codex prompt', () => {
  test('a codex job for an agent gets the rules, not the profile, body, notes or messages; an old worker is refused', async () => {
    const home = await temp('home')
    const agent = await makeAgent()
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${agent.dir}\nBOT_CMD=true\n`)
    const aDir = authDir(home)
    const inv = await createInvite(aDir, 'demo-linux', NOW)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, NOW)
    if (!en.ok) throw new Error(en.error)
    const jobs = createJobService({ home, authDirPath: aDir, now: () => NOW, botDir: async b => (b === 'helperbot' ? agent.dir : null), localEnabled: async () => false })
    const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
    const post = async (b: object) => {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW }))!
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }
    // Notes are still refused for such a job.
    expect((await post({ on: 'demo-linux', prompt: 'hi', bot: 'helperbot', harness: 'codex', memory: 'tomato-plan' })).status).toBe(400)
    const made = await post({ on: 'demo-linux', prompt: 'Plant the beds.', bot: 'helperbot', harness: 'codex' })
    expect(made.status).toBe(201)
    const job = made.body.job as { id: string; package: { sha256: string } }
    expect(job.package.sha256).toMatch(/^[0-9a-f]{64}$/)
    const gzName = (await readdir(join(home, 'jobs'))).find(n => n.startsWith(job.id) && n.endsWith('.package.tar.gz'))!
    const gz = await readFile(join(home, 'jobs', gzName))

    // The worker: a fake codex that writes the prompt (its last argument) to a file.
    const wHome = await temp('worker')
    const seen = join(wHome, 'prompt.txt')
    const bin = join(wHome, 'fake-codex')
    await writeFile(bin, `#!/bin/sh\nfor last; do :; done\nprintf '%s' "$last" > ${JSON.stringify(seen)}\n`, { mode: 0o755 })
    const finished: Parameters<JobLink['finish']>[0][] = []
    const lines: string[] = []
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { finished.push(r) }, fetchPackage: async () => gz }
    expect(await runJob({ id: job.id, harness: 'codex', prompt: 'Plant the beds.', timeoutSec: 60, jobKey: 'k', agent: 'helperbot', package: { sha256: job.package.sha256, files: 4, bytes: 1 } }, link, {
      home: wHome, tailnet: { status: async () => null } as never, bins: { codex: bin, claude: null }, env: {}, userHome: wHome, botDirs: [], now: () => NOW,
    }, l => { lines.push(l) })).toBe('ok')
    // It ran (the fake prints nothing, so the job itself is marked failed for that; the prompt is what is checked).
    expect(finished).toHaveLength(1)
    expect(String(finished[0]!.result)).not.toContain('refused')
    const prompt = await readFile(seen, 'utf8')
    expect(prompt.startsWith('> You are a job sent by helperbot')).toBe(true)
    expect(prompt.endsWith('Your task:\n\nPlant the beds.')).toBe(true)
    expectRulesOnly(prompt, false) // this job names no card
    expect(lines.some(l => l.includes('rules given as text (rules only: no profile, notes or messages)'))).toBe(true)
    // Nothing of the package was laid out on the worker.
    expect(await readdir(join(wHome, 'jobs')).catch(() => [])).not.toContain('.package')

    // A worker that does not say it reads rules-only packages is not handed the job: it ends with the reason.
    const second = await post({ on: 'demo-linux', prompt: 'Again.', bot: 'helperbot', harness: 'grok' })
    expect(second.status).toBe(201)
    const got = await jobs.claimNext('demo-linux', 0, 10, { package: true, packageV2: true, packageRules: false, tools: true })
    expect(got).toBeNull()
    const ended = (await jobs.list()).filter(j => j.result?.includes('too old to read them'))
    expect(ended.length).toBeGreaterThan(0)
  })
})
