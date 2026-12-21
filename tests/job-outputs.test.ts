// Files a job brings back besides its commits (src/workers/job-outputs.ts): what the worker reads from the job's folder, what
// the primary keeps and serves, the CLI, the card, the notice and the job's page. Example jobs and files only; no real home.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-outputs.test.ts

import type { RunDeps } from '../src/workers/worker-types.ts'
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { chmod, link, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { checkOutputName, cleanLeftOut, collectOutputs, jobOutputsDir, kindsWords, makeOutputDir, OUTPUT_DIR_NAME, outputDir, outputsTaskLine, outputType, servedType, shownKind } from '../src/workers/job-outputs.ts'
import { noticeText } from '../src/workers/job-notice.ts'
import { planCard } from '../src/workers/job-card.ts'
import { finish, newJob, type Job } from '../src/workers/job-store.ts'
import { workerBodyLimit, WORKER_BODY_MAX } from '../src/workers/worker-auth.ts'
import type { JobFull } from '../src/workers/run-record.ts'
import { mkdtemp } from './tmp.ts'
import { copyJobFiles, filesLines } from '../src/workers/job-words.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, WorkerJobPayload } from '../src/workers/worker-types.ts'

const temp = (tag: string) => mkdtemp(join(tmpdir(), `syai-outputs-${tag}-`))
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const SMALL = { fileBytes: 100, jobBytes: 250, files: 3 }

describe('names and types', () => {
  test('a name is letters, digits, . _ -, at most 100, not hidden, no path, no ..', () => {
    for (const ok of ['demo.mp4', 'home-page_1.png', 'site.zip', 'a', 'x'.repeat(100)]) expect(checkOutputName(ok)).toBe(true)
    for (const bad of ['', '.hidden', '../x', 'a/b', 'a\\b', 'a b.png', 'x'.repeat(101), 'a..b', 'é.png', '-'.repeat(3), 'a\n.png']) expect(checkOutputName(bad)).toBe(false)
  })
  test('only pictures and mp4/webm are shown as themselves; svg and html are downloads', () => {
    expect([shownKind('a.PNG'), shownKind('b.jpeg'), shownKind('c.webm'), shownKind('d.mp4')]).toEqual(['image', 'image', 'video', 'video'])
    for (const n of ['x.svg', 'x.html', 'x.htm', 'x.zip', 'x.mov', 'x', 'x.js']) {
      expect(shownKind(n)).toBeNull()
      expect(servedType(n)).toBe('application/octet-stream')
    }
    expect(outputType('report.pdf')).toBe('application/pdf')
    expect(outputType('page.html')).toBe('text/html')
    expect(outputType('noext')).toBe('application/octet-stream')
    expect(kindsWords([{ name: 'a.png' }, { name: 'b.png' }, { name: 'c.mp4' }, { name: 'd.zip' }])).toBe('2 images, 1 video, 1 other')
  })
  test('the left-out list from the wire is cleaned and capped', () => {
    const v = cleanLeftOut([{ name: 'a\u001b[31m.png', why: 'it is\na link' }, { name: 1, why: 'x' }, ...Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, why: 'y' }))])!
    expect(v[0]).toEqual({ name: 'a?[31m.png', why: 'it is a link' })
    expect(v.length).toBe(19) // 20 taken, one dropped as malformed
    expect(cleanLeftOut('nope')).toBeUndefined()
  })
})

describe('the worker reads the job\'s files folder (outside the sandbox, so nothing in it is trusted)', () => {
  test('plain files come back in name order; links, folders, bad names, hard links, empty and oversize files are left out with why', async () => {
    const root = await temp('collect')
    const job = join(root, 'job')
    await mkdir(job)
    const secret = join(root, 'secret.txt')
    await writeFile(secret, 'not for the job')
    const dir = await makeOutputDir(job)
    expect(dir).toBe(outputDir(job))
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('*\n')
    await writeFile(join(dir, 'b-shot.png'), PNG)
    await writeFile(join(dir, 'a-report.txt'), 'all good')
    await symlink(secret, join(dir, 'leak.txt'))
    await link(secret, join(dir, 'hard.txt'))
    await mkdir(join(dir, 'site'))
    await writeFile(join(dir, 'bad name.png'), 'x')
    await writeFile(join(dir, '.hidden'), 'x')
    await writeFile(join(dir, 'empty.txt'), '')
    await writeFile(join(dir, 'huge.bin'), Buffer.alloc(101))
    const got = await collectOutputs(job, SMALL)
    expect(got.files.map(f => [f.name, f.data.toString('hex')])).toEqual([['a-report.txt', Buffer.from('all good').toString('hex')], ['b-shot.png', PNG.toString('hex')]])
    const why = Object.fromEntries(got.left.map(l => [l.name, l.why]))
    expect(why['leak.txt']).toBe('it is a link')
    expect(why['hard.txt']).toBe('it is a hard link')
    expect(why.site).toContain('a folder')
    expect(why['bad?name.png']).toContain('name is not allowed')
    expect(why['.hidden']).toContain('name is not allowed')
    expect(why['empty.txt']).toBe('it is empty')
    expect(why['huge.bin']).toContain('over the limit of 100 bytes')
    expect(JSON.stringify(got)).not.toContain('not for the job')
  })
  test('the count and the job total are capped; what goes over is named, the rest still come', async () => {
    const job = await temp('caps')
    const dir = await makeOutputDir(job)
    for (const n of ['a', 'b', 'c', 'd']) await writeFile(join(dir, `${n}.txt`), Buffer.alloc(90, n))
    const got = await collectOutputs(job, SMALL)
    expect(got.files.map(f => f.name)).toEqual(['a.txt', 'b.txt'])
    expect(got.left).toEqual([{ name: 'c.txt', why: 'over the limit of 250 bytes for one job' }, { name: 'd.txt', why: 'over the limit of 250 bytes for one job' }])
    const job2 = await temp('count')
    const dir2 = await makeOutputDir(job2)
    for (const n of ['a', 'b', 'c', 'd']) await writeFile(join(dir2, `${n}.txt`), 'x')
    expect((await collectOutputs(job2, SMALL)).left).toEqual([{ name: 'd.txt', why: 'over the limit of 3 files' }])
  })
  test('a files folder that is itself a link is not read at all; no folder is no files', async () => {
    const root = await temp('dirlink')
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await writeFile(join(elsewhere, 'private.txt'), 'private')
    const job = join(root, 'job')
    await mkdir(job)
    expect(await collectOutputs(job)).toEqual({ files: [], left: [] })
    await symlink(elsewhere, join(job, OUTPUT_DIR_NAME))
    const got = await collectOutputs(job)
    expect(got.files).toEqual([])
    expect(got.left[0]!.why).toContain('not a plain folder')
    // makeOutputDir replaces a planted link with a real folder, and never touches what the link pointed at.
    await makeOutputDir(job)
    expect((await stat(join(elsewhere, 'private.txt'))).isFile()).toBe(true)
    expect(await readdir(join(job, OUTPUT_DIR_NAME))).toEqual(['.gitignore'])
  })
  test('a link put at its name while it is read changes nothing: the folder is read from outside the job\'s own folder', async () => {
    const root = await temp('aside')
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await writeFile(join(elsewhere, 'a.txt'), 'private')
    const job = join(root, 'job')
    await mkdir(job)
    const dir = await makeOutputDir(job)
    await writeFile(join(dir, 'a.txt'), 'mine')
    const got = await collectOutputs(job, undefined, () => symlink(elsewhere, dir))
    expect(got.files.map(f => [f.name, f.data.toString()])).toEqual([['a.txt', 'mine']])
    expect((await readdir(root)).sort()).toEqual(['elsewhere', 'job'])
    expect(await readFile(join(elsewhere, 'a.txt'), 'utf8')).toBe('private')
    // Undisturbed, the folder is back where it was.
    const job2 = await temp('back')
    await writeFile(join(await makeOutputDir(job2), 'b.txt'), 'b')
    await collectOutputs(job2)
    expect((await readdir(outputDir(job2))).sort()).toEqual(['.gitignore', 'b.txt'])
  })
})

/** A primary with one enrolled worker and one claimed job. */
async function primary(now = { t: Date.parse('2026-12-02T10:00:00Z') }) {
  const home = await temp('primary')
  const dir = authDir(home)
  await mkdir(dir, { recursive: true })
  const spki = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  await writeFile(join(dir, 'workers.json'), JSON.stringify({ workers: [{ name: 'demo-linux', tokenHash: await digest('demo-linux'), nodeId: 'n-1', publicKey: spki, createdAt: 1 }], invites: [] }))
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, log: () => {}, now: () => now.t })
  const route = async (req: Request, ctx: object) => (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, now: () => now.t } as never))!
  const workerCtx = { via: 'worker', access: 'worker', worker: { name: 'demo-linux', tokenHash: await digest('demo-linux') } }
  const made = await jobs.create({ worker: 'demo-linux', prompt: 'record the login flow' })
  if (!made.ok) throw new Error(made.error)
  const claim = await route(new Request('http://x/api/worker/next?wait=0'), workerCtx)
  const claimed = (await claim.json()) as { job: { id: string; jobKey: string; files?: boolean } }
  return { home, jobs, route, workerCtx, now, id: claimed.job.id, key: claimed.job.jobKey, payload: claimed.job }
}

describe('the primary keeps the files', () => {
  test('a new primary offers files with a one-shot job; the worker sends each with the job key, before the end', async () => {
    const p = await primary()
    expect(p.payload.files).toBe(true)
    const put = (name: string, data: Buffer, key = p.key) => p.route(new Request(`http://x/api/worker/jobs/${p.id}/file?name=${encodeURIComponent(name)}`, { method: 'POST', body: data, headers: { 'x-job-key': key, 'content-length': String(data.length) } }), p.workerCtx)
    expect((await put('shot.png', PNG, 'wrong-key')).status).toBe(403)
    expect((await put('../shot.png', PNG)).status).toBe(400)
    expect((await put('shot.png', PNG)).status).toBe(200)
    expect((await put('shot.png', PNG)).status).toBe(409)
    expect((await put('page.html', Buffer.from('<script>alert(1)</script>'))).status).toBe(200)
    const job = (await p.jobs.get(p.id))!
    expect(job.files!.map(f => [f.name, f.type, f.bytes])).toEqual([['shot.png', 'image/png', PNG.length], ['page.html', 'text/html', 25]])
    expect(job.beatAt).toBe(p.now.t)
    expect(await readFile(join(jobOutputsDir(p.home, p.id), 'shot.png'))).toEqual(PNG)
    // The end report carries what was left out; after the end nothing more is taken.
    expect(await p.jobs.finish(p.id, 'demo-linux', p.key, { status: 'done', result: 'ok', filesLeft: [{ name: 'site', why: 'it is a folder (zip it to bring it back)' }] })).toMatchObject({ ok: true })
    expect((await p.jobs.get(p.id))!.filesLeft).toEqual([{ name: 'site', why: 'it is a folder (zip it to bring it back)' }])
    expect((await p.jobs.putFile(p.id, 'demo-linux', p.key, 'late.png', PNG))).toMatchObject({ ok: false, status: 403 })
  })
  test('the caps are checked again here: a file, the job total, the count', async () => {
    const p = await primary()
    expect(await p.jobs.putFile(p.id, 'demo-linux', p.key, 'big.bin', Buffer.alloc(25 * 1024 * 1024 + 1))).toMatchObject({ ok: false, status: 413 })
    expect(await p.jobs.putFile(p.id, 'demo-linux', p.key, 'empty.bin', Buffer.alloc(0))).toMatchObject({ ok: false, status: 413 })
    expect(await p.jobs.putFile(p.id, 'demo-linux', p.key, 'one.bin', Buffer.alloc(25 * 1024 * 1024))).toMatchObject({ ok: true })
    expect(await p.jobs.putFile(p.id, 'demo-linux', p.key, 'two.bin', Buffer.alloc(25 * 1024 * 1024))).toMatchObject({ ok: true })
    expect(await p.jobs.putFile(p.id, 'demo-linux', p.key, 'three.bin', Buffer.alloc(1))).toMatchObject({ ok: false, status: 413 })
    const q = await primary()
    for (let i = 0; i < 20; i++) expect((await q.jobs.putFile(q.id, 'demo-linux', q.key, `f${i}.txt`, Buffer.from('x'))).ok).toBe(true)
    expect(await q.jobs.putFile(q.id, 'demo-linux', q.key, 'f20.txt', Buffer.from('x'))).toMatchObject({ ok: false, status: 413 })
    // Two names that differ only in capitals would be one file on a disk that ignores them.
    const c = await primary()
    expect(await c.jobs.putFile(c.id, 'demo-linux', c.key, 'Shot.png', PNG)).toMatchObject({ ok: true })
    expect(await c.jobs.putFile(c.id, 'demo-linux', c.key, 'shot.png', PNG)).toMatchObject({ ok: false, status: 409 })
    // Another worker cannot put a file on this job.
    expect(await q.jobs.putFile(q.id, 'demo-mac', q.key, 'x.txt', Buffer.from('x'))).toMatchObject({ ok: false, status: 404 })
  })
  test('the gate lets a file call carry one file, no more', () => {
    expect(workerBodyLimit('/api/worker/jobs/j-abcdef12/file')).toBe(26 * 1024 * 1024)
    expect(workerBodyLimit('/api/worker/jobs/j-abcdef12/events')).toBe(WORKER_BODY_MAX)
  })
  test('the files go with the commits after two weeks, by the injected clock', async () => {
    const p = await primary()
    await p.jobs.putFile(p.id, 'demo-linux', p.key, 'shot.png', PNG)
    await p.jobs.finish(p.id, 'demo-linux', p.key, { status: 'done', result: 'ok' })
    p.now.t += 13 * 24 * 3600_000
    await p.jobs.sweepAll()
    expect((await p.jobs.get(p.id))!.files).toHaveLength(1)
    p.now.t += 2 * 24 * 3600_000
    await p.jobs.sweepAll()
    const job = (await p.jobs.get(p.id))!
    expect(job.files).toBeUndefined()
    expect(job.filesExpired).toBe(true)
    expect(existsSync(jobOutputsDir(p.home, p.id))).toBe(false)
    expect(filesLines(job)).toEqual(['its files were kept two weeks and have been removed'])
  })
})

describe('the dashboard serves a kept file, never as a page', () => {
  test('a picture as itself; HTML as an opaque download; ranges; only listed names; same reach as the log', async () => {
    const p = await primary()
    await p.jobs.putFile(p.id, 'demo-linux', p.key, 'shot.png', PNG)
    await p.jobs.putFile(p.id, 'demo-linux', p.key, 'page.html', Buffer.from('<script>alert(1)</script>'))
    await p.jobs.putFile(p.id, 'demo-linux', p.key, 'demo.mp4', Buffer.from('0123456789'))
    // A file left in the folder by hand is not served: only what the record lists.
    await writeFile(join(jobOutputsDir(p.home, p.id), 'extra.png'), PNG)
    const owner = { access: 'full', via: 'session', signIn: true }
    const get = (name: string, ctx: object = owner, headers: Record<string, string> = {}) => p.route(new Request(`http://x/api/jobs/${p.id}/files/${name}`, { headers }), ctx)
    const png = await get('shot.png')
    expect(png.status).toBe(200)
    expect(png.headers.get('content-type')).toBe('image/png')
    expect(png.headers.get('x-content-type-options')).toBe('nosniff')
    expect(png.headers.get('content-security-policy')).toStartWith('sandbox;')
    expect(png.headers.get('content-disposition')).toBeNull()
    expect(Buffer.from(await png.arrayBuffer())).toEqual(PNG)
    const html = await get('page.html')
    expect(html.headers.get('content-type')).toBe('application/octet-stream')
    expect(html.headers.get('content-disposition')).toStartWith('attachment')
    const dl = await p.route(new Request(`http://x/api/jobs/${p.id}/files/shot.png?download=1`), owner)
    expect(dl.headers.get('content-type')).toBe('application/octet-stream')
    expect(dl.headers.get('content-disposition')).toContain('filename="shot.png"')
    const part = await get('demo.mp4', owner, { range: 'bytes=2-5' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-type')).toBe('video/mp4')
    expect(await part.text()).toBe('2345')
    expect((await get('extra.png')).status).toBe(404)
    expect((await get('..%2Fx.json')).status).toBe(404)
    expect((await get('shot.png', p.workerCtx)).status).toBe(403)
    expect((await get('shot.png', { access: 'full', via: 'host' })).status).toBe(403)
  })
})

/** A stand-in for the Agent SDK child: saves the task it was given and leaves files in the job's files folder. */
async function fakeChild(dir: string): Promise<string> {
  const p = join(dir, 'fake-sdk')
  await writeFile(p, `#!/bin/bash
SEEN=${JSON.stringify(dir)}
cat > "$SEEN/task.txt"
CWD=""; while [ $# -gt 0 ]; do [ "$1" = "--cwd" ] && CWD="$2"; shift; done
if [ -d "$CWD/${OUTPUT_DIR_NAME}" ]; then
  printf 'frame' > "$CWD/${OUTPUT_DIR_NAME}/login.mp4"
  ln -s /etc/hosts "$CWD/${OUTPUT_DIR_NAME}/hosts.txt"
fi
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Recorded it.","total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5}}'
`)
  await chmod(p, 0o755)
  return p
}

async function runWithFiles(o: { files?: true; send?: JobLink['sendFile'] }) {
  const home = await temp('worker')
  const scratch = await temp('scratch')
  const sent: { name: string; data: string }[] = []
  const finished: Record<string, unknown>[] = []
  const link: JobLink = {
    report: async () => ({ cancel: false }),
    finish: async b => { finished.push(b as never) },
    sendFile: o.send ?? (async f => { sent.push({ name: f.name, data: f.data.toString() }); return { ok: true } }),
  }
  const d = {
    home, tailnet: {} as never, claudeBin: '/bin/true', userHome: scratch, botDirs: [], toolServer: null,
    env: { PATH: process.env.PATH, HOME: scratch }, jobSdk: [await fakeChild(scratch)], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0002', from: 'this computer' }),
    beat: () => () => {}, log: () => {},
  } as unknown as RunDeps
  const payload: WorkerJobPayload = { id: 'j-files0001', prompt: 'record the login flow', timeoutSec: 60, jobKey: 'k', runner: 'agent-sdk', ...(o.files ? { files: true as const } : {}) }
  await runJob(payload, link, d, () => {})
  return { sent, finished, task: await readFile(join(scratch, 'task.txt'), 'utf8').catch(() => '') }
}

describe('a job on a worker brings files back', () => {
  test('told about the folder; its plain file is sent before the end, its link is left out and said', async () => {
    const r = await runWithFiles({ files: true })
    expect(r.task).toContain(outputsTaskLine())
    expect(r.task).toContain('record the login flow')
    expect(r.sent).toEqual([{ name: 'login.mp4', data: 'frame' }])
    expect(r.finished).toHaveLength(1)
    expect(r.finished[0]).toMatchObject({ status: 'done', filesLeft: [{ name: 'hosts.txt', why: 'it is a link' }] })
  })
  test('a file the primary refuses is left out with its reason', async () => {
    const r = await runWithFiles({ files: true, send: async () => ({ ok: false, error: 'over the limit of 20 files' }) })
    expect(r.finished[0]!.filesLeft).toEqual([{ name: 'hosts.txt', why: 'it is a link' }, { name: 'login.mp4', why: 'the primary did not take it: over the limit of 20 files' }])
  })
  test('an older primary (no files word): no folder, no line in the task, nothing sent, the end report as before', async () => {
    const r = await runWithFiles({})
    expect(r.task).not.toContain(OUTPUT_DIR_NAME)
    expect(r.sent).toEqual([])
    expect(r.finished[0]).not.toHaveProperty('filesLeft')
  })
})

const ended = (o: Partial<Job> = {}): Job => {
  const j = newJob({ id: 'j-done0001', worker: 'demo-linux', prompt: 'x', timeoutSec: 60 }, 1000)
  return { ...j, status: 'done', startedAt: 1000, endedAt: 61_000, result: 'Recorded the login flow.', ...o }
}
const FILES = [{ name: 'login.mp4', type: 'video/mp4', bytes: 4_400_000, sha256: 'a'.repeat(64), at: 1 }, { name: 'home.png', type: 'image/png', bytes: 317_000, sha256: 'b'.repeat(64), at: 1 }]

describe('where the files are listed', () => {
  test('job status: each with type and size, the copy command, and what was left out', () => {
    expect(filesLines(ended({ files: FILES, filesLeft: [{ name: 'site', why: 'it is a folder (zip it to bring it back)' }] }))).toEqual([
      '2 files came back: seeyourai job fetch j-done0001 --files <folder>',
      '  login.mp4  video/mp4  4.2 MB',
      '  home.png  image/png  310 KB',
      'left out: site (it is a folder (zip it to bring it back))',
    ])
    expect(filesLines(ended())).toEqual([])
  })
  test('the notice gives counts, kinds and size, never the names', () => {
    const text = noticeText({ job: ended({ files: [...FILES, { name: 'login-example.com', type: 'application/octet-stream', bytes: 10, sha256: 'c'.repeat(64), at: 1 }] }), kind: 'done', events: [] })
    expect(text).toContain('Files: 3 (1 image, 1 video, 1 other, 4.5 MB), on the job\'s page or with seeyourai job fetch j-done0001 --files <folder>.')
    expect(text).not.toContain('login-example.com')
    expect(text).not.toContain('home.png')
  })
  test('the card\'s closing note lists them with the command', () => {
    const j = ended({ files: FILES, card: { bot: 'helperbot', id: 'TASK-9', written: 0, noteAt: 0, started: true, closed: false } })
    const text = planCard(j, [], 100_000)!.actions.map(a => (a as { text?: string }).text ?? '').join('\n')
    expect(text).toContain('Files (2), on the job\'s page or with seeyourai job fetch j-done0001 --files <folder>:')
    expect(text).toContain('login.mp4  video/mp4  4.2 MB')
  })
  test('finish keeps only a clean left-out list', () => {
    const j = { ...newJob({ id: 'j-done0002', worker: 'demo-linux', prompt: 'x', timeoutSec: 60 }, 1), status: 'running' as const, claimedAt: 1 }
    const s = finish(j as Job, 'demo-linux', { status: 'done', result: 'ok', filesLeft: [{ name: 'a.txt', why: 'it is a link' }, 'junk'] }, 2)
    expect(s.ok && s.job.filesLeft).toEqual([{ name: 'a.txt', why: 'it is a link' }])
  })
})

describe('job fetch --files copies into a folder the person names', () => {
  test('made when missing; nothing is overwritten; only listed names are read', async () => {
    const home = await temp('fetch')
    const id = 'j-done0001'
    await mkdir(jobOutputsDir(home, id), { recursive: true })
    await writeFile(join(jobOutputsDir(home, id), 'login.mp4'), 'frame')
    await writeFile(join(jobOutputsDir(home, id), 'home.png'), PNG)
    const into = join(await temp('into'), 'out', 'j-done0001')
    const r = await copyJobFiles({ home, job: ended({ files: FILES }), into })
    expect(r).toMatchObject({ ok: true, copied: ['login.mp4', 'home.png'] })
    expect(await readFile(join(into, 'login.mp4'), 'utf8')).toBe('frame')
    await writeFile(join(into, 'home.png'), 'mine')
    const again = await copyJobFiles({ home, job: ended({ files: FILES }), into })
    expect(again.ok).toBe(false)
    expect(!again.ok && again.error).toContain('already in')
    expect(await readFile(join(into, 'home.png'), 'utf8')).toBe('mine')
    expect(await copyJobFiles({ home, job: ended(), into })).toEqual({ ok: false, error: 'it came back with no files' })
    expect(await copyJobFiles({ home, job: { ...ended(), status: 'running' }, into })).toEqual({ ok: false, error: 'it has not ended yet: its files come back when it does' })
  })
})

describe('the job\'s page', () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  test('pictures and videos shown from the file route, every file a download, the command, and what was left out', async () => {
    const { JobDetailView } = (await ui('components/JobDetail.tsx')) as { JobDetailView: (p: Record<string, unknown>) => ReactElement }
    const job: JobFull = {
      id: 'j-done0001', worker: 'demo-linux', status: 'done', outcome: 'done', createdAt: 1000, startedAt: 1000, endedAt: 61_000, agent: 'helperbot', runner: 'claude-code', billing: 'plan',
      result: 'Recorded it.', files: [...FILES, { name: 'page.html', type: 'text/html', bytes: 900, at: 1 }], filesLeft: [{ name: 'site', why: 'it is a folder (zip it to bring it back)' }],
    }
    const html = renderToStaticMarkup(h(JobDetailView, { job, events: [], actions: { answer: async () => {}, say: async () => {}, cancel: async () => {}, copy: async () => {} }, now: 70_000 }))
    expect(html).toContain('3 files came back')
    expect(html).toContain('<video src="/api/jobs/j-done0001/files/login.mp4"')
    expect(html).toContain('<img src="/api/jobs/j-done0001/files/home.png"')
    expect(html).not.toContain('src="/api/jobs/j-done0001/files/page.html"')
    expect(html).toContain('href="/api/jobs/j-done0001/files/page.html?download=1"')
    expect(html).toContain('seeyourai job fetch j-done0001 --files &lt;folder&gt;')
    expect(html).toContain('it is a folder (zip it to bring it back)')
    const none = renderToStaticMarkup(h(JobDetailView, { job: { ...job, files: undefined, filesLeft: undefined }, events: [], actions: { answer: async () => {}, say: async () => {}, cancel: async () => {}, copy: async () => {} }, now: 70_000 }))
    expect(none).not.toContain('job-files')
  })
})
