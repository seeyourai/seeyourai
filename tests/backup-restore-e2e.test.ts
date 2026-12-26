// A whole install, backed up and restored into an empty home on a different path, compared piece by
// piece; plus what goes wrong around it: files written during the backup, a chat with archive files, a
// damaged or cut-off archive, a target that is not empty, and a disk that fills up (simulated: the copy
// and write steps are told to fail with ENOSPC, since a test cannot fill a real disk safely).
// Temp folders and invented data only: nothing here reads or writes the real home.

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createBackup, restoreBackup, verifyBackup, type Manifest } from '../src/backup/index.ts'
import { mkdtempSync } from './tmp.ts'

const T0 = new Date('2026-12-01T02:03:04.000Z')
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), `backup-e2e-${p}-`)))
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const enospc = (what: string) => Object.assign(new Error(`ENOSPC: no space left on device, ${what}`), { code: 'ENOSPC' })

function git(dir: string, ...args: string[]): string {
  const r = Bun.spawnSync(['git', '-C', dir, '-c', 'user.email=helperbot@example.com', '-c', 'user.name=helperbot', '-c', 'commit.gpgsign=false', ...args])
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
  return r.stdout.toString().trim()
}

function filesUnder(root: string, rel = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(root, rel))) {
    const r = rel ? `${rel}/${name}` : name
    const st = lstatSync(join(root, r))
    if (st.isDirectory()) out.push(...filesUnder(root, r))
    else if (st.isFile()) out.push(r)
  }
  return out.sort()
}

/** Paths the backup leaves out on purpose (each is in manifest.skipped with its reason). */
const SKIPPED_ON_PURPOSE = [
  'bin/', 'checkouts/', 'index/', 'data/helperbot/cache/', 'data/helperbot/browser/',
  'channels/helperbot/telegram/bot.pid', '.launch-gate.lock',
]

interface Install { home: string; brain: string; remote: string; db: Database; secrets: string[] }

/** An invented, complete install: every kind of piece an install holds, in its usual place. */
function buildInstall(): Install {
  const root = tmp('install')
  const home = join(root, 'demo-user', '.seeyourai')
  const brains = join(root, 'demo-user', 'brains')
  const w = (rel: string, body: string | Buffer, mode?: number) => {
    mkdirSync(join(home, rel, '..'), { recursive: true })
    writeFileSync(join(home, rel), body)
    if (mode) chmodSync(join(home, rel), mode)
  }
  const secrets = [
    'bots/helperbot.env', 'channels/helperbot/telegram/.env', 'job-credentials/anthropic-api-key', 'job-credentials/api-keys.json', 'job-credentials/api-key-use.json',
    'worker/worker-key.pem', 'tls/key.pem', 'auth/sessions.json',
  ]
  // settings and this computer
  w('config', 'TELEGRAM_ADMIN_CHAT_ID=1000\nDEFAULT_STOP_ACCOUNT_SYNC=on\n')
  w('settings.json', '{"theme":"dark"}\n')
  w('notify-settings.json', '{"quiet":false}\n')
  w('computer-settings.json', '{"name":"demo-host"}\n')
  w('computers.json', '{"computers":[{"name":"demo-linux","address":"demo-linux.example.com"}]}\n')
  w('computer-id', 'host_0123456789abcdef0123456789abcdef\n', 0o600)
  // agent declarations: one with a git brain outside the home, one app agent with a plain folder inside it
  w('bots/helperbot.env', `BOT_DIR=${join(brains, 'helperbot')}\nSEEYOURAI_DIR=${home}\nTELEGRAM_BOT_TOKEN=000:example-token\n`, 0o600)
  w('bots/appbot.env', `BOT_DIR=${join(home, 'provisioned', 'appbot')}\nGIT_SYNC=off\n`, 0o600)
  w('bots/appbot.settings.json', '{"permissions":{"defaultMode":"dontAsk"}}\n')
  w('provisioned/appbot/CLAUDE.md', '# appbot\nAn invented app agent.\n')
  w('provisioned/appbot/memory/MEMORY.md', '- the person likes short answers\n')
  w('provisioned/appbot/.mcp.json', '{"mcpServers":{}}\n')
  // sign-in, people and devices
  w('auth/devices.json', '{"devices":[{"name":"demo-phone"}]}\n')
  w('auth/people.json', '{"people":[{"name":"Demo Person","email":"person@example.com"}]}\n')
  w('auth/sessions.json', '{"sessions":[{"id":"s-1"}]}\n', 0o600)
  // channels: settings and tokens, and a web chat with archive files
  w('channels/helperbot/telegram/access.json', '{"allowFrom":["1000"]}\n')
  w('channels/helperbot/telegram/.env', 'TELEGRAM_BOT_TOKEN=000:example-token\n', 0o600)
  w('channels/helperbot/telegram/bot.pid', '4242')
  w('channels/helperbot/web/threads/main.archive/2026-10.jsonl', '{"id":"oct-1","text":"hello in october"}\n')
  w('channels/helperbot/web/threads/main.archive/2026-10.meta.json', '{"month":"2026-10","lines":1}\n')
  w('channels/helperbot/web/threads/main.archive/2026-11.jsonl', '{"id":"nov-1","text":"hello in november"}\n')
  w('channels/helperbot/web/threads/main.jsonl', '{"id":"dec-1","text":"hello in december"}\n')
  // mail, schedules, usage
  w('mail/helperbot/inbox/msg-2.md', 'from: demobot\n\nsecond message\n')
  w('mail/helperbot/seen/2026-12/msg-1.md', 'from: demobot\n\nfirst message\n')
  w('scheduler/helperbot.json', '{"schedules":[{"name":"morning","cron":"0 8 * * *"}]}\n')
  w('usage/2026-12.jsonl', '{"tokens":10}\n')
  // jobs, their records, worker enrolment and keys
  w('jobs/j-demo0001/record.json', '{"id":"j-demo0001","status":"done"}\n')
  w('jobs/j-demo0001/events.jsonl', '{"t":"started"}\n{"t":"done"}\n')
  w('local-jobs.json', '{"jobs":[]}\n')
  w('job-trusted-computers.json', '{"computers":[]}\n')
  w('job-credentials/anthropic-api-key', 'sk-example-not-a-key\n', 0o600)
  w('job-credentials/api-keys.json', '{"keys":[{"key":"sk-example-not-a-key"}]}\n', 0o600)
  w('job-credentials/api-key-use.json', '{"days":{}}\n', 0o600)
  w('worker/enrolment.json', '{"main":"demo-host"}\n')
  w('worker/worker-key.pem', '-----BEGIN EXAMPLE KEY-----\nAAAA\n-----END EXAMPLE KEY-----\n', 0o600)
  w('tls/cert.pem', '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n')
  w('tls/key.pem', '-----BEGIN EXAMPLE KEY-----\nBBBB\n-----END EXAMPLE KEY-----\n', 0o600)
  // agent data, with a live database and a file the running install removes during the backup
  w('data/helperbot/notes.txt', 'demo-host notes\n')
  w('data/helperbot/zz-temp.json', '{"partial":true}\n')
  w('data/helperbot/cache/page.html', 'cached')
  w('data/helperbot/browser/Profile/Cookies', 'profile')
  // left out on purpose
  w('bin/seeyourai', '#!/bin/sh\n')
  w('checkouts/old/README', 'clone')
  w('index/history.db', 'rebuildable')
  w('.launch-gate.lock', '1')
  const db = new Database(join(home, 'data', 'helperbot', 'state.db'))
  db.run('PRAGMA journal_mode = WAL')
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)')
  db.run("INSERT INTO t (v) VALUES ('first')")
  // the brain: memory and board in git, pushed to its remote
  const remote = join(root, 'remote', 'helperbot-brain.git')
  mkdirSync(remote, { recursive: true })
  git(remote, 'init', '-q', '--bare', '-b', 'main')
  const brain = join(brains, 'helperbot')
  mkdirSync(join(brain, 'backlog', 'tasks'), { recursive: true })
  mkdirSync(join(brain, 'memory'), { recursive: true })
  git(brain, 'init', '-q', '-b', 'main')
  writeFileSync(join(brain, 'backlog', 'tasks', 'task-1 - Demo card.md'), '---\nid: task-1\ntitle: Demo card\nstatus: To Do\n---\n')
  writeFileSync(join(brain, 'memory', 'MEMORY.md'), '- demo fact\n')
  git(brain, 'add', '.'); git(brain, 'commit', '-qm', 'brain')
  git(brain, 'remote', 'add', 'origin', remote)
  git(brain, 'push', '-q', 'origin', 'main')
  return { home, brain, remote, db, secrets }
}

const isSkippedOnPurpose = (p: string) => SKIPPED_ON_PURPOSE.some(s => (s.endsWith('/') ? p.startsWith(s) : p === s))

function neverTheRealHome(...paths: string[]) {
  const t = realpathSync(tmpdir())
  for (const p of paths) expect(p.startsWith(t)).toBe(true)
}

describe('a whole install comes back in an empty home on another path', () => {
  test('backed up while it runs, restored, compared piece by piece', async () => {
    const ins = buildInstall()
    const { home } = ins
    const before = new Map(filesUnder(home).map(p => [p, readFileSync(join(home, p))]))
    const out = tmp('out')
    const staging = tmp('staging')
    neverTheRealHome(home, out, staging)

    const during: string[] = []
    const { archive, manifest } = await createBackup({
      home, outDir: out, version: '2026.12.1', now: () => T0, stagingParent: staging,
      beforeCopy: rel => {
        if (rel === 'channels/helperbot/web/threads/main.jsonl' && !during.includes('chat')) {
          during.push('chat') // a reply lands while the chat is being copied
          appendFileSync(join(home, rel), '{"id":"dec-2","text":"written during the backup"}\n')
        }
        if (rel === 'data/helperbot/notes.txt' && !during.includes('db')) {
          during.push('db') // the agent writes to its live database
          ins.db.run("INSERT INTO t (v) VALUES ('during')")
        }
        if (rel === 'data/helperbot/state.db' && !during.includes('rm')) {
          during.push('rm') // a temporary file the install removes; it sorts later, so it is already listed
          rmSync(join(home, 'data/helperbot/zz-temp.json'))
        }
        if (rel === 'mail/helperbot/inbox/msg-2.md' && !during.includes('mail')) {
          during.push('mail') // the mail channel moves the message to seen/ just as it is copied
          mkdirSync(join(home, 'mail/helperbot/seen/2026-12'), { recursive: true })
          renameSync(join(home, rel), join(home, 'mail/helperbot/seen/2026-12/msg-2.md'))
        }
      },
    })
    ins.db.close()
    expect(during.sort()).toEqual(['chat', 'db', 'mail', 'rm'])
    expect(readdirSync(staging)).toEqual([]) // the working copy (it holds secrets) is gone
    expect((statSync(archive).mode & 0o777).toString(8)).toBe('600')
    expect((await verifyBackup(archive)).problems).toEqual([])

    // what was left out, and why
    const skipped = new Map(manifest.skipped.map(s => [s.path, s.reason]))
    for (const s of ['bin', 'checkouts', 'index', 'data/helperbot/cache', 'data/helperbot/browser', 'channels/helperbot/telegram/bot.pid', '.launch-gate.lock']) expect(skipped.has(s)).toBe(true)
    expect(skipped.get('data/helperbot/zz-temp.json')).toContain('removed or renamed while the backup ran')
    expect(skipped.get('mail/helperbot/inbox/msg-2.md')).toContain('removed or renamed while the backup ran')

    // the brains: the git one is listed with its remote and head, the plain app folder is carried
    const helper = manifest.brains.find(b => b.agent === 'helperbot')!
    expect(helper.remote).toBe(ins.remote)
    expect(helper.head).toBe(git(ins.brain, 'rev-parse', 'HEAD'))
    expect(helper.inBackup).toBeUndefined()
    const app = manifest.brains.find(b => b.agent === 'appbot')!
    expect(app.inBackup).toBe(true)
    expect(skipped.has('provisioned/appbot')).toBe(false)

    // restore on "another computer": a different user folder, a home that does not exist yet
    const elsewhere = tmp('new-computer')
    const target = join(elsewhere, 'demo-user-2', '.seeyourai')
    neverTheRealHome(target)
    const r = await restoreBackup(archive, target, [home])
    expect(r.target).toBe(target)
    expect(r.filesRestored).toBe(manifest.files.length)

    // piece by piece: everything that was not left out on purpose is there, byte for byte
    const restored = filesUnder(target).filter(p => p !== 'manifest.json')
    const changed = new Set(['channels/helperbot/web/threads/main.jsonl', 'data/helperbot/zz-temp.json', 'mail/helperbot/inbox/msg-2.md', 'data/helperbot/state.db'])
    const expected = [...before.keys()].filter(p => !isSkippedOnPurpose(p) && !changed.has(p) && !/-(wal|shm)$/.test(p))
    for (const p of expected) expect({ p, same: restored.includes(p) && sha(readFileSync(join(target, p))) === sha(before.get(p)!) }).toEqual({ p, same: true })
    expect(restored.filter(p => isSkippedOnPurpose(p))).toEqual([])
    expect(restored.sort()).toEqual([...expected, 'channels/helperbot/web/threads/main.jsonl', 'data/helperbot/state.db', 'mail/helperbot/seen/2026-12/msg-2.md'].sort())

    // the chat: archive months intact, the live file with the line written during the backup
    expect(readFileSync(join(target, 'channels/helperbot/web/threads/main.jsonl'), 'utf8')).toContain('dec-2')
    expect(readFileSync(join(target, 'channels/helperbot/web/threads/main.archive/2026-10.jsonl'), 'utf8')).toContain('oct-1')
    // the mail moved during the backup is there once, in seen/
    expect(readFileSync(join(target, 'mail/helperbot/seen/2026-12/msg-2.md'), 'utf8')).toContain('second message')
    // the live database: a consistent copy that holds the row written before it was copied
    const rdb = new Database(join(target, 'data/helperbot/state.db'), { readonly: true })
    expect((rdb.query('SELECT v FROM t ORDER BY id').all() as { v: string }[]).map(x => x.v)).toEqual(['first', 'during'])
    expect((rdb.query('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok')
    rdb.close()
    // secrets come back readable by the owner only
    for (const s of ins.secrets) expect({ s, mode: (statSync(join(target, s)).mode & 0o077) }).toEqual({ s, mode: 0 })
    expect(statSync(target).mode & 0o777).toBe(0o700)

    // the board and memory come back from the brain's remote, at the head the manifest names
    const clone = join(elsewhere, 'demo-user-2', 'brains', 'helperbot')
    Bun.spawnSync(['git', 'clone', '-q', helper.remote!, clone])
    expect(git(clone, 'rev-parse', 'HEAD')).toBe(helper.head!)
    expect(existsSync(join(clone, 'backlog/tasks/task-1 - Demo card.md'))).toBe(true)

    // KNOWN GAPS, pinned so a fix changes this test on purpose:
    // 1. paths are not rewritten: the restored declaration still points at the old home and brain folder.
    expect(readFileSync(join(target, 'bots/helperbot.env'), 'utf8')).toContain(`SEEYOURAI_DIR=${home}`)
    // 2. the computer keeps its identity: a restored home answers as the old computer (right for a replacement,
    //    wrong if the old one still runs).
    expect(readFileSync(join(target, 'computer-id'), 'utf8')).toBe(before.get('computer-id')!.toString())
    // 3. restore writes manifest.json into the new home and gives every file a new modification time.
    expect(existsSync(join(target, 'manifest.json'))).toBe(true)
  })

  test('brain changes not yet committed or pushed are in neither the archive nor the remote (known gap)', async () => {
    const ins = buildInstall(); ins.db.close()
    writeFileSync(join(ins.brain, 'backlog', 'tasks', 'task-2 - Not pushed.md'), '---\nid: task-2\n---\n')
    const { manifest } = await createBackup({ home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0 })
    expect(manifest.files.some(f => f.path.includes('task-2'))).toBe(false)
    expect(manifest.brains.find(b => b.agent === 'helperbot')!.note).toBeUndefined() // nothing warns about it
  })
})

describe('damaged archives restore nothing', () => {
  const cuts: [string, (b: Buffer) => Buffer][] = [
    ['cut off at half', b => b.subarray(0, Math.floor(b.length / 2))],
    // bsdtar pads the compressed stream with zeros to a 10240-byte block, and a cut inside that padding
    // loses nothing; this one cuts into the gzip trailer (its checksum and length) instead.
    ['cut off just before the end of its data', b => { let end = b.length; while (end > 0 && b[end - 1] === 0) end--; return b.subarray(0, end - 6) }],
    ['one byte changed in the middle', b => { const c = Buffer.from(b); c[Math.floor(c.length / 2)]! ^= 0xff; return c }],
    ['empty', () => Buffer.alloc(0)],
  ]
  test.each(cuts)('%s', async (_name, damage) => {
    const ins = buildInstall(); ins.db.close()
    const { archive } = await createBackup({ home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0 })
    const bad = join(tmp('bad'), 'seeyourai-backup-damaged.tar.gz')
    writeFileSync(bad, damage(readFileSync(archive)))
    const v = await verifyBackup(bad)
    expect(v.ok).toBe(false)
    expect(v.dir).toBeNull()
    const target = join(tmp('t'), 'restored')
    await expect(restoreBackup(bad, target, [ins.home])).rejects.toThrow(/did not verify/)
    expect(existsSync(target)).toBe(false)
  })
})

describe('a home that is not empty', () => {
  test('is refused, and what is in it is untouched', async () => {
    const ins = buildInstall(); ins.db.close()
    const { archive } = await createBackup({ home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0 })
    const other = tmp('other-home')
    writeFileSync(join(other, 'config'), 'MINE=1\n')
    await expect(restoreBackup(archive, other, [ins.home])).rejects.toThrow(/already exists/)
    expect(readdirSync(other)).toEqual(['config'])
    expect(readFileSync(join(other, 'config'), 'utf8')).toBe('MINE=1\n')
  })
})

describe('a disk that fills up (simulated with ENOSPC)', () => {
  test('while the backup copies: it stops, says the disk is full, and leaves no archive and no working copy', async () => {
    const ins = buildInstall(); ins.db.close()
    const out = tmp('out'); const staging = tmp('staging')
    const p = createBackup({
      home: ins.home, outDir: out, version: 'x', now: () => T0, stagingParent: staging,
      beforeCopy: rel => { if (rel === 'data/helperbot/notes.txt') throw enospc(`copyfile '${rel}'`) },
    })
    await expect(p).rejects.toThrow(/disk is full: data\/helperbot\/notes.txt/)
    expect(readdirSync(out)).toEqual([])
    expect(readdirSync(staging)).toEqual([])
  })

  test('while a database is snapshotted: the same', async () => {
    const ins = buildInstall(); ins.db.close()
    const out = tmp('out')
    const full = Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
    const p = createBackup({ home: ins.home, outDir: out, version: 'x', now: () => T0, beforeCopy: rel => { if (rel.endsWith('state.db')) throw full } })
    await expect(p).rejects.toThrow(/disk is full/)
    expect(readdirSync(out)).toEqual([])
  })

  test('while the restore writes: the half-made home is removed, and the same restore works once there is room', async () => {
    const ins = buildInstall(); ins.db.close()
    const { archive, manifest } = await createBackup({ home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0 })
    const target = join(tmp('t'), 'restored')
    let n = 0
    await expect(restoreBackup(archive, target, [ins.home], tmpdir(), { beforeWrite: rel => { if (++n === 5) throw enospc(`write '${rel}'`) } }))
      .rejects.toThrow(/stopped part way.*ENOSPC/s)
    expect(existsSync(target)).toBe(false)
    const r = await restoreBackup(archive, target, [ins.home])
    expect(r.filesRestored).toBe(manifest.files.length)
  })
})

describe('a running install changes under the backup', () => {
  test('a folder removed after it was listed does not stop the backup', async () => {
    const ins = buildInstall(); ins.db.close()
    mkdirSync(join(ins.home, 'data/helperbot/zz-gone'), { recursive: true })
    writeFileSync(join(ins.home, 'data/helperbot/zz-gone/x.json'), '{}')
    const { manifest, archive } = await createBackup({
      home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0,
      beforeCopy: rel => { if (rel === 'data/helperbot/notes.txt') rmSync(join(ins.home, 'data/helperbot/zz-gone'), { recursive: true }) },
    })
    expect(manifest.skipped.find(s => s.path === 'data/helperbot/zz-gone')?.reason).toContain('removed or renamed')
    expect((await verifyBackup(archive)).ok).toBe(true)
  })

  test('the archive name is never inside the home it backs up', async () => {
    const ins = buildInstall(); ins.db.close()
    const { archive } = await createBackup({ home: ins.home, outDir: tmp('out'), version: 'x', now: () => T0 })
    expect(relative(ins.home, archive).startsWith('..')).toBe(true)
    const m = JSON.parse(Bun.spawnSync(['tar', '-xzOf', archive, 'manifest.json']).stdout.toString()) as Manifest
    expect(m.files.some(f => f.path.endsWith('.tar.gz'))).toBe(false)
  })
})
