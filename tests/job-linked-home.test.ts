// A link in the worker user's home to the drive the seeyourai home is on: a job's rules close every entry of that home, and Claude
// Code resolves a link in them, so closing the link as it is would close the job's own folder. Invented folders and names only.

import { describe, expect, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { chmod, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inside, openLinkedDirs } from '../src/workers/job-command.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'
import { mkdtemp } from './tmp.ts'

const JOB = 'j-linked01'
type Settings = { permissions: { allow: string[]; deny: string[] }; sandbox: { filesystem: { denyRead: string[]; allowRead: string[] } } }

/** As Claude Code reads a rule or a sandbox path: a link in it is resolved. */
const resolved = (p: string): string => { try { return realpathSync(p) } catch { return p } }
const ruleDenies = (s: Settings, p: string) => s.permissions.deny.some(r => { const m = /^Read\(\/(\/.*?)(?:\/\*\*)?\)$/.exec(r); return !!m && inside(p, resolved(m[1]!)) })
/** Named on the sandbox's list by itself, not only through a folder that holds the job. */
const named = (s: Settings, p: string) => s.sandbox.filesystem.denyRead.some(d => inside(p, resolved(d)) && !s.sandbox.filesystem.allowRead.some(a => inside(a, resolved(d))))
/** The sandbox: allowRead opens again what denyRead closed. */
const sandboxDenies = (s: Settings, p: string) => s.sandbox.filesystem.denyRead.some(d => inside(p, resolved(d))) && !s.sandbox.filesystem.allowRead.some(a => inside(p, a))

/** A home beside a "drive" that holds the seeyourai home, `setup` for the links, and the settings a job with a network host is given there. */
async function settingsWith(setup: (o: { user: string; drive: string; root: string }) => Promise<void>, driveName = 'drive') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'syai-linked-home-')))
  const user = join(root, 'user'); const drive = join(root, driveName); const home = join(drive, 'x', '.seeyourai')
  for (const d of [join(home, 'jobs', 'j-other001'), join(home, 'bots'), join(drive, 'photos'), join(drive, 'x', 'notes'), join(user, 'stuff'), join(user, '.bun'), join(root, 'elsewhere')]) await mkdir(d, { recursive: true })
  await setup({ user, drive, root })
  const child = join(root, 'fake-sdk')
  await writeFile(child, `#!/bin/bash
S=""; while [ $# -gt 0 ]; do [ "$1" = "--settings" ] && S="$2"; shift; done
cp "$S" ${JSON.stringify(join(root, 'seen.json'))}
cat > /dev/null
echo '{"type":"result","subtype":"success","is_error":false,"result":"ok","total_cost_usd":0.01,"usage":{"input_tokens":1,"output_tokens":1}}'
`)
  await chmod(child, 0o755)
  let why = ''
  const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { why = JSON.stringify(r) } }
  const d = {
    home, tailnet: {} as never, claudeBin: '/bin/true', userHome: user, botDirs: [], toolServer: null,
    env: { PATH: process.env.PATH, HOME: user }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0003', from: 'this computer' }),
    resolveHost: async () => ['93.184.216.34'], beat: () => () => {}, log: () => {},
  } as unknown as RunDeps
  const payload: WorkerJobPayload = { id: JOB, prompt: 'demo', timeoutSec: 60, jobKey: 'k', runner: 'agent-sdk', allowHosts: ['registry.example.com'] }
  await runJob(payload, link, d, () => {})
  if (!await Bun.file(join(root, 'seen.json')).exists()) throw new Error(`the job did not start: ${why}`)
  const s = JSON.parse(await readFile(join(root, 'seen.json'), 'utf8')) as Settings
  return { s, root, user, drive, home, jobDir: join(home, 'jobs', JOB) }
}

/** The job's own folders are open to its tools and its commands. */
function ownIsOpen(t: { s: Settings; home: string; jobDir: string }) {
  for (const p of [join(t.jobDir, 'a.txt'), join(t.home, 'jobs', '.package', JOB, 'x')]) expect([p, ruleDenies(t.s, p)]).toEqual([p, false])
  expect(sandboxDenies(t.s, join(t.jobDir, 'a.txt'))).toBe(false)
  expect(t.s.permissions.allow).toContain(`Read(/${t.jobDir}/**)`)
}

describe('a link in the home to where the job is', () => {
  test('to the drive: the job reads its own folder, and everything beside the way to it stays closed', async () => {
    const t = await settingsWith(async ({ user, drive }) => { await symlink(drive, join(user, 'drive')) })
    ownIsOpen(t)
    for (const p of [join(t.drive, 'photos', 'a'), join(t.drive, 'x', 'notes', 'a'), join(t.home, 'bots', 'a'), join(t.home, 'jobs', 'j-other001', 'a'), join(t.user, 'stuff', 'a')]) {
      expect([p, ruleDenies(t.s, p), named(t.s, p), sandboxDenies(t.s, p)]).toEqual([p, true, true, true])
    }
    // The drive is closed whole to the job's commands too, so what appears on it later is as well.
    expect(sandboxDenies(t.s, join(t.drive, 'made-later'))).toBe(true)
    expect(ruleDenies(t.s, join(t.user, '.bun', 'a'))).toBe(false)
  })

  test('to the seeyourai home, the jobs folder, and through a second link: the same', async () => {
    const t = await settingsWith(async ({ user, drive }) => {
      await symlink(join(drive, 'x', '.seeyourai'), join(user, '.seeyourai'))
      await symlink(join(drive, 'x', '.seeyourai', 'jobs'), join(user, 'jobs'))
      await symlink(drive, join(user, 'drive'))
      await symlink('drive/x', join(user, 'again'))
      // On the way down, a link back up and one to the same folder.
      await symlink(drive, join(drive, 'x', 'up'))
      await symlink('x', join(drive, 'alias'))
    })
    ownIsOpen(t)
    for (const p of [join(t.drive, 'photos', 'a'), join(t.drive, 'x', 'notes', 'a'), join(t.home, 'bots', 'a'), join(t.home, 'jobs', 'j-other001', 'a')]) expect([p, ruleDenies(t.s, p), sandboxDenies(t.s, p)]).toEqual([p, true, true])
  })

  test('to a folder that holds the home as well: the toolchains of the home stay open, the rest of it closed', async () => {
    const t = await settingsWith(async ({ user, root }) => { await symlink(root, join(user, 'all')) })
    ownIsOpen(t)
    for (const p of [join(t.root, 'elsewhere', 'a'), join(t.drive, 'photos', 'a'), join(t.user, 'stuff', 'a')]) expect([p, ruleDenies(t.s, p), sandboxDenies(t.s, p)]).toEqual([p, true, true])
    expect([ruleDenies(t.s, join(t.user, '.bun', 'a')), sandboxDenies(t.s, join(t.user, '.bun', 'a'))]).toEqual([false, false])
  })

  test.if(process.platform === 'darwin')('into a guarded folder the job is on, spelt in other letters: the names are the disk\'s', async () => {
    const t = await settingsWith(async ({ user }) => { await symlink(join(user, 'documents'), join(user, 'docs')) }, 'user/Documents')
    ownIsOpen(t)
    expect(ruleDenies(t.s, join(t.drive, 'photos', 'a'))).toBe(true)
  })

  test('a link elsewhere, one that leads nowhere and a loop are closed by their own names, as before', async () => {
    const t = await settingsWith(async ({ user, root }) => {
      await symlink(join(root, 'elsewhere'), join(user, 'other'))
      await symlink(join(root, 'gone'), join(user, 'nowhere'))
      await symlink('loop-b', join(user, 'loop-a'))
      await symlink('loop-a', join(user, 'loop-b'))
    })
    ownIsOpen(t)
    for (const n of ['other', 'nowhere', 'loop-a', 'loop-b']) {
      expect(t.s.permissions.deny).toContain(`Read(/${join(t.user, n)}/**)`)
      expect(t.s.sandbox.filesystem.denyRead).toContain(join(t.user, n))
    }
    expect(ruleDenies(t.s, join(t.root, 'elsewhere', 'a'))).toBe(true)
    // Nothing of the drive is named: no link leads there.
    expect(t.s.permissions.deny.some(r => r.includes(join(t.drive, 'photos')))).toBe(false)
  })
})

describe('openLinkedDirs', () => {
  const job = '/Volumes/demo/x/.seeyourai/jobs/j-a'
  const base = { own: [job], userHome: '/h', listed: ['/h', '/Volumes/demo/x/.seeyourai', '/Volumes/demo/x/.seeyourai/jobs'] }
  const tree: Record<string, string[]> = { '/Volumes': ['demo', 'other', 'System'], '/Volumes/demo': ['x', 'photos'], '/Volumes/demo/x': ['.seeyourai', 'notes'] }
  const run = (links: Record<string, string>, list = (d: string) => { if (!tree[d]) throw new Error(`listed ${d}`); return tree[d]! }) => {
    const looked: string[] = []
    return { ...openLinkedDirs({ ...base, privateDirs: Object.keys(links), real: p => links[p] ?? (p === '/Volumes/System' ? '/' : p), list: d => { looked.push(d); return list(d) } }), looked }
  }

  test('lists only the folders on the way to the job, never the target of a link the job is not behind', () => {
    const r = run({ '/h/drive': '/Volumes/demo', '/h/other': '/Volumes/other', '/h/docs': '/h/Documents/kept' })
    expect(r.looked).toEqual(['/Volumes/demo', '/Volumes/demo/x'])
    expect(r.privateDirs).toEqual(['/h/other', '/h/docs', '/Volumes/demo/photos', '/Volumes/demo/x/notes'])
    expect(r.closed).toEqual(['/Volumes/demo'])
  })
  test('a target that cannot be listed stays closed whole', () => {
    const r = run({ '/h/drive': '/Volumes/demo' }, d => { if (d === '/Volumes/demo') return tree[d]!; throw new Error('EACCES') })
    expect(r.privateDirs).toEqual(['/h/drive'])
    expect(r.closed).toEqual([])
  })
  test('a link to `/`, also one found on the way, closes nothing: the system\'s own folders are there', () => {
    expect(run({ '/h/root': '/' })).toEqual({ privateDirs: [], closed: [], looked: [] })
    expect(run({ '/h/drives': '/Volumes' }).privateDirs).toEqual(['/Volumes/other', '/Volumes/demo/photos', '/Volumes/demo/x/notes'])
  })
})
