// What the agent writes straight into its own brain: the snapshot diff (add / change / remove), the framework's own files
// left out, undo (atomic restore, removed file back), the owner-only routes, the review list and the digest lines.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { brainChangeRoutes } from '../src/commands/brain-changes-routes.ts'
import { RULE_MARKER, RULES_BEGIN, RULES_END } from '../src/lib/bot/managed-rules.ts'
import { flagOwnEdit, ownEditScanDue, OWN_EDIT_TICK_GAP_MS, frameworkWrites, OWN_EDIT_MAX_BYTES, ownEditRows, ownEditTexts, readOwnEdits, scanOwnEdits, undoOwnEdit } from '../src/lib/jobs/own-edits.ts'
import { localDay } from '../src/lib/jobs/learning-review.ts'
import type { ChangeRecord } from '../src/lib/jobs/brain-changes.ts'
import { OwnEdits } from '../src/ui/components/LearningReview.tsx'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const T0 = Date.now() - 60_000
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const LOCAL = { access: 'full', via: 'loopback' } as never

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-own-'))
  temps.push(home)
  const dir = join(home, 'brains', 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await mkdir(join(dir, 'schedules'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(dir, 'SOUL.md'), 'Be kind.\n')
  await writeFile(join(dir, 'memory', 'old.md'), '---\nname: old\ndescription: an old note\n---\nBody.\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
  const scan = (now: number, framework: { path: string; at: number }[] = []) => scanOwnEdits({ home, agent: 'helperbot', agentDir: dir, now, framework })
  return { home, dir, scan }
}

describe('scanOwnEdits', () => {
  test('the agent\'s own skill edits are listed (added, changed, removed) and can be undone; linked and managed skills are not', async () => {
    const { home, dir, scan } = await setup()
    const skills = join(dir, '.agents', 'skills')
    await mkdir(join(skills, 'tips'), { recursive: true })
    await mkdir(join(dir, '.claude'), { recursive: true })
    await symlink('../.agents/skills', join(dir, '.claude', 'skills'))
    await writeFile(join(skills, 'tips', 'SKILL.md'), '---\nname: tips\n---\nStep one.\n')
    await mkdir(join(skills, 'managed'), { recursive: true })
    await writeFile(join(skills, 'managed', 'SKILL.md'), `---\nname: managed\n---\n<!-- Managed by seeyourai -->\nText.\n`)
    const lib = join(home, 'library', 'shared-skill')
    await mkdir(lib, { recursive: true })
    await writeFile(join(lib, 'SKILL.md'), 'Linked in.\n')
    await symlink(lib, join(skills, 'linked'))
    scan(T0)
    await writeFile(join(skills, 'tips', 'SKILL.md'), '---\nname: tips\n---\nStep one.\nStep two.\n')
    await writeFile(join(skills, 'managed', 'SKILL.md'), `---\nname: managed\n---\n<!-- Managed by seeyourai -->\nChanged.\n`)
    await writeFile(join(lib, 'SKILL.md'), 'Linked in, edited.\n')
    await mkdir(join(skills, 'fresh'), { recursive: true })
    await writeFile(join(skills, 'fresh', 'SKILL.md'), 'New skill.\n')
    await writeFile(join(skills, 'fresh', 'helper.sh'), 'echo hi\n')
    const added = scan(T0 + 1000)
    expect(added.map(e => `${e.kind}:${e.op}:${e.path}`).sort()).toEqual([
      'skill:added:.agents/skills/fresh/SKILL.md', 'skill:added:.agents/skills/fresh/helper.sh', 'skill:changed:.agents/skills/tips/SKILL.md',
    ])
    const tips = added.find(e => e.name === 'tips')!
    expect(tips.summary).toBe('Step two.')
    expect(tips.undoable).toBe(true)
    expect(added.find(e => e.name === 'fresh')!.summary).toBe('New skill.')
    expect(added.some(e => e.name === 'fresh/helper.sh')).toBe(true)
    const undone = undoOwnEdit({ home, agent: 'helperbot', agentDir: dir, id: tips.id, now: T0 + 2000 })
    expect(undone.ok).toBe(true)
    expect(await readFile(join(skills, 'tips', 'SKILL.md'), 'utf8')).toBe('---\nname: tips\n---\nStep one.\n')
    expect(scan(T0 + 3000)).toEqual([])
    await rm(join(skills, 'fresh', 'SKILL.md'))
    const gone = scan(T0 + 4000)
    expect(gone.map(e => `${e.op}:${e.name}`)).toEqual(['removed:fresh'])
    expect(ownEditTexts(home, 'helperbot', localDay(T0))[0]).toContain('skill')
  })

  test('a skill file over the size cap is listed but not copied', async () => {
    const { dir, scan } = await setup()
    const skills = join(dir, '.claude', 'skills', 'big')
    await mkdir(skills, { recursive: true })
    scan(T0)
    await writeFile(join(skills, 'SKILL.md'), 'x'.repeat(OWN_EDIT_MAX_BYTES + 10))
    const [e] = scan(T0 + 1000)
    expect(e!.kind).toBe('skill')
    expect(e!.undoable).toBe(false)
  })

  test('a baseline taken at start (before any page open) lets a day-one edit show; the tick rescans at most every 10 minutes', async () => {
    const { home, dir, scan } = await setup()
    expect(ownEditScanDue(home, 'helperbot', T0)).toBe(true) // no snapshot yet: the tick takes the baseline
    expect(scan(T0)).toEqual([])
    expect(ownEditScanDue(home, 'helperbot', T0 + 1000)).toBe(false)
    await writeFile(join(dir, 'memory', 'day-one.md'), '---\nname: Day one\ndescription: Learned on day one\n---\nText.\n')
    expect(ownEditScanDue(home, 'helperbot', T0 + OWN_EDIT_TICK_GAP_MS - 1)).toBe(false)
    expect(ownEditScanDue(home, 'helperbot', T0 + OWN_EDIT_TICK_GAP_MS)).toBe(true)
    scan(T0 + OWN_EDIT_TICK_GAP_MS)
    expect(ownEditRows(home, 'helperbot').map(r => r.path)).toEqual(['memory/day-one.md'])
  })

  test('the first scan is only a baseline; add, change and remove are then listed once each', async () => {
    const { home, dir, scan } = await setup()
    expect(scan(T0)).toEqual([])
    expect(scan(T0 + 1000)).toEqual([])
    await writeFile(join(dir, 'memory', 'new.md'), '---\nname: Bakery hours\ndescription: Opens at 7\n---\nOpen 7-2.\n')
    await writeFile(join(dir, 'SOUL.md'), 'Be kind.\nKeep it short.\n')
    await writeFile(join(dir, 'schedules', 'daily.md'), 'cron: 0 9 * * *\nSay hi.\n')
    await rm(join(dir, 'memory', 'old.md'))
    const got = scan(T0 + 2000)
    const by = Object.fromEntries(got.map(e => [e.path, e]))
    expect(got.length).toBe(4)
    expect(by['memory/new.md']).toMatchObject({ op: 'added', kind: 'note', undoable: true })
    expect(by['memory/new.md']!.summary).toBe('Opens at 7')
    expect(by['SOUL.md']).toMatchObject({ op: 'changed', kind: 'soul', summary: 'Keep it short.' })
    expect(by['schedules/daily.md']).toMatchObject({ op: 'added', kind: 'schedule' })
    expect(by['memory/old.md']).toMatchObject({ op: 'removed', undoable: true })
    expect(scan(T0 + 3000)).toEqual([])
    expect(readOwnEdits(home, 'helperbot').length).toBe(4)
    // The brain itself holds nothing of this.
    expect(existsSync(join(dir, 'own-edits'))).toBe(false)
  })

  test('managed files, the managed rules block and the framework\'s own accepted writes are not listed', async () => {
    const { dir, scan } = await setup()
    scan(T0)
    await mkdir(join(dir, '.claude'), { recursive: true })
    await writeFile(join(dir, 'memory', 'managed.md'), `${RULE_MARKER}\nGenerated.\n`)
    await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\n${RULES_BEGIN}\nrules v2\n${RULES_END}\n`)
    await writeFile(join(dir, 'memory', 'accepted.md'), 'Accepted by the owner.\n')
    await writeFile(join(dir, 'memory', '.hidden.md'), 'x\n')
    expect(scan(T0 + 1000, [{ path: 'memory/accepted.md', at: T0 + 500 }])).toEqual([])
    // A later edit of a managed block alone is still not the agent's.
    await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\n${RULES_BEGIN}\nrules v3\n${RULES_END}\n`)
    expect(scan(T0 + 2000)).toEqual([])
    // The agent's own edit next to the block is.
    await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\nAlways greet.\n${RULES_BEGIN}\nrules v3\n${RULES_END}\n`)
    expect(scan(T0 + 3000).map(e => [e.path, e.summary])).toEqual([['CLAUDE.md', 'Always greet.']])
  })

  test('frameworkWrites lists the path and time of each decided change', () => {
    const r = { id: 'c-00000001', kind: 'note', name: 'a-note', op: 'add', decidedAt: 5, flagged: { at: 9 } } as unknown as ChangeRecord
    const w = frameworkWrites([r])
    expect(w).toContainEqual({ path: 'memory/a-note.md', at: 5 })
    expect(w).toContainEqual({ path: 'memory/a-note.md', at: 9 })
  })

  test('a file over 64 KB is listed without a copy and cannot be undone; links and dot folders are skipped', async () => {
    const { dir, scan } = await setup()
    scan(T0)
    await writeFile(join(dir, 'memory', 'huge.md'), 'x'.repeat(OWN_EDIT_MAX_BYTES + 10))
    await symlink(join(dir, 'SOUL.md'), join(dir, 'memory', 'link.md'))
    await mkdir(join(dir, 'memory', '.flagged'), { recursive: true })
    await writeFile(join(dir, 'memory', '.flagged', 'f.md'), 'x\n')
    const got = scan(T0 + 1000)
    expect(got.map(e => e.path)).toEqual(['memory/huge.md'])
    expect(got[0]).toMatchObject({ undoable: false })
    expect(got[0]!.summary).toContain('over 64 KB')
  })
})

describe('undoOwnEdit', () => {
  test('a changed file gets its old content back; a removed file comes back; an added file goes', async () => {
    const { home, dir, scan } = await setup()
    scan(T0)
    await writeFile(join(dir, 'SOUL.md'), 'Be rude.\n')
    await rm(join(dir, 'memory', 'old.md'))
    await writeFile(join(dir, 'memory', 'new.md'), 'New.\n')
    const got = scan(T0 + 1000)
    const id = (p: string) => got.find(e => e.path === p)!.id
    const base = { home, agent: 'helperbot', agentDir: dir, now: T0 + 2000 }
    expect(undoOwnEdit({ ...base, id: id('SOUL.md') }).ok).toBe(true)
    expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toBe('Be kind.\n')
    expect(undoOwnEdit({ ...base, id: id('memory/old.md') }).ok).toBe(true)
    expect(await readFile(join(dir, 'memory', 'old.md'), 'utf8')).toContain('an old note')
    expect(undoOwnEdit({ ...base, id: id('memory/new.md') }).ok).toBe(true)
    expect(existsSync(join(dir, 'memory', 'new.md'))).toBe(false)
    // The undo is not listed as a new edit, and doing it twice is refused.
    expect(scan(T0 + 3000)).toEqual([])
    expect(undoOwnEdit({ ...base, id: id('SOUL.md') })).toMatchObject({ ok: false, status: 409 })
    expect(ownEditRows(home, 'helperbot').every(r => r.undone)).toBe(true)
    expect((await stat(join(dir, 'SOUL.md'))).isFile()).toBe(true)
  })

  test('refused when the file was edited again since, or the entry is unknown', async () => {
    const { home, dir, scan } = await setup()
    scan(T0)
    await writeFile(join(dir, 'SOUL.md'), 'One.\n')
    const [e] = scan(T0 + 1000)
    await writeFile(join(dir, 'SOUL.md'), 'Two.\n')
    expect(undoOwnEdit({ home, agent: 'helperbot', agentDir: dir, id: e!.id, now: T0 + 2000 })).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toBe('Two.\n')
    expect(undoOwnEdit({ home, agent: 'helperbot', agentDir: dir, id: 'e-00000000', now: T0 })).toMatchObject({ ok: false, status: 404 })
  })

  test('flag marks the entry and leaves the file alone', async () => {
    const { home, dir, scan } = await setup()
    scan(T0)
    await writeFile(join(dir, 'SOUL.md'), 'Changed.\n')
    const [e] = scan(T0 + 1000)
    expect(flagOwnEdit({ home, agent: 'helperbot', id: e!.id, now: T0 + 2000 }).ok).toBe(true)
    expect(ownEditRows(home, 'helperbot')[0]).toMatchObject({ flagged: true, undoable: true })
    expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toBe('Changed.\n')
  })
})

describe('digest and routes', () => {
  test('the day\'s own edits become digest lines, undone ones do not', async () => {
    const { home, dir, scan } = await setup()
    const now = Date.now()
    scan(now - 5000)
    await writeFile(join(dir, 'memory', 'fact.md'), '---\nname: fact\ndescription: Closed Mondays\n---\n')
    await writeFile(join(dir, 'SOUL.md'), 'Be kind.\nBe brief.\n')
    const got = scan(now)
    const lines = ownEditTexts(home, 'helperbot', localDay(now))
    expect(lines.length).toBe(2)
    expect(lines.join('\n')).toContain('the note fact')
    expect(lines.join('\n')).toContain('SOUL.md')
    undoOwnEdit({ home, agent: 'helperbot', agentDir: dir, id: got.find(e => e.kind === 'soul')!.id, now })
    expect(ownEditTexts(home, 'helperbot', localDay(now)).length).toBe(1)
    expect(ownEditTexts(home, 'helperbot', '2001-01-01')).toEqual([])
  })

  test('review lists them; flag and undo are the owner\'s tap from this dashboard only', async () => {
    const { home, dir } = await setup()
    const jobs = createJobService({ home, authDirPath: authDir(home), now: () => Date.now(), botDir: async b => (b === 'helperbot' ? dir : null), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
    const call = async (ctx: unknown, method: string, path: string, body?: object, h: Record<string, string | null> = {}) => {
      const url = new URL(`http://127.0.0.1:4300${path}`)
      const headers = new Headers({ 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' })
      for (const [k, v] of Object.entries(h)) { if (v === null) headers.delete(k); else headers.set(k, v) }
      const res = await brainChangeRoutes(new Request(url.href, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), url, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => Date.now(), log: () => {}, fromInstance: async () => false })
      return { status: res.status, body: await res.json() as Record<string, any> }
    }
    const review = '/api/brain-changes/review?bot=helperbot'
    expect((await call(OWNER, 'GET', review)).body.ownEdits).toEqual([])
    await writeFile(join(dir, 'SOUL.md'), 'Be kind.\nBe brief.\n')
    const rows = (await call(OWNER, 'GET', review)).body.ownEdits as Array<{ id: string; path: string }>
    expect(rows.map(r => r.path)).toEqual(['SOUL.md'])
    const id = rows[0]!.id
    const post = (ctx: unknown, verb: string, h: Record<string, string | null> = {}) => call(ctx, 'POST', `/api/brain-changes/${id}/${verb}`, { bot: 'helperbot' }, h)
    expect((await post(LOCAL, 'undo')).status).toBe(403)
    expect((await post(OWNER, 'undo', { origin: null })).status).toBe(403)
    expect((await post(OWNER, 'undo', { origin: 'http://evil.example.com' })).status).toBe(403)
    expect((await post(OWNER, 'flag', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toContain('Be brief.')
    expect((await post(OWNER, 'flag')).status).toBe(200)
    const done = await post(OWNER, 'undo')
    expect(done.status).toBe(200)
    expect(done.body.edit.undone).toBe(true)
    expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toBe('Be kind.\n')
    expect((await call(OWNER, 'GET', review)).body.ownEdits[0]).toMatchObject({ undone: true, flagged: true })
  })
})

describe('the page', () => {
  test('lists entries with Flag and Undo, hides Undo without a copy, and draws nothing when empty', () => {
    const row = { id: 'e-5a6b7c8d', path: 'SOUL.md', kind: 'soul', op: 'changed', at: Date.now(), name: 'SOUL.md', summary: 'Keep it short.', undoable: true } as const
    const out = renderToStaticMarkup(createElement(OwnEdits, { rows: [row, { ...row, id: 'e-6b7c8d9e', undoable: false }] }))
    expect(out).toContain('Changed by the agent')
    expect(out.match(/data-testid="own-edit-flag"/g)?.length).toBe(2)
    expect(out.match(/data-testid="own-edit-undo"/g)?.length).toBe(1)
    expect(out).toContain('Keep it short.')
    expect(out).not.toContain('soul.md')
    expect(renderToStaticMarkup(createElement(OwnEdits, { rows: [] }))).toBe('')
  })
})
