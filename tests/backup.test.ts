// `seeyourai backup`: what goes in and out, hash checks, and a restore that only ever writes into a new empty folder.
// Temp homes and invented data only.

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { createBackup, refuseTarget, restoreBackup, stripCredentials, unsafeName, verifyBackup } from '../src/backup/index.ts'
import { mkdtempSync } from './tmp.ts'

const T0 = new Date('2026-01-02T03:04:05.000Z')
const tmp = (p: string) => mkdtempSync(join(tmpdir(), `backup-test-${p}-`))

function fakeHome(): string {
  const home = tmp('home')
  const w = (rel: string, body: string | Buffer) => { mkdirSync(join(home, rel, '..'), { recursive: true }); writeFileSync(join(home, rel), body) }
  w('config', 'TELEGRAM_ADMIN_CHAT_ID=1000\n')
  w('bots/helperbot.env', `BOT_DIR=${join(home, 'brains', 'helperbot')}\nTELEGRAM_BOT_TOKEN=000:example\n`)
  w('auth/devices.json', '{"devices":[]}')
  w('data/helperbot/notes.txt', 'demo-host notes')
  w('data/helperbot/browser/Profile/Cookies', 'profile')
  w('data/helperbot/node_modules/x/index.js', 'x')
  w('channels/helperbot/web/threads/voice.jsonl', '{"t":"hi"}\n')
  w('channels/helperbot/telegram/bot.pid', '123')
  w('.watchdog/tick.log', 'x'.repeat(5000))
  w('.watchdog/small.log', 'ok')
  w('data/helperbot/big.bin', Buffer.alloc(30000, 1))
  w('bin/seeyourai', '#!/bin/sh')
  w('signing/identity.p12', 'demo key')
  w('checkouts/old/README', 'clone')
  symlinkSync('/etc', join(home, 'data', 'outside-link'))
  const db = new Database(join(home, 'data', 'helperbot', 'state.db'))
  db.run('PRAGMA journal_mode = WAL')
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)')
  db.run("INSERT INTO t (v) VALUES ('demo')")
  // left open: the database is live while it is backed up
  fakeHome.open = db
  return home
}
fakeHome.open = null as Database | null

const make = async (home: string, extra: Record<string, unknown> = {}) =>
  createBackup({ home, outDir: tmp('out'), version: '2026.1.1', now: () => T0, maxFileBytes: 20000, maxLogBytes: 1000, ...extra })

const tar = (args: string[]) => { const r = Bun.spawnSync(['tar', ...args]); if (r.exitCode !== 0) throw new Error(r.stderr.toString()); return r }

describe('create', () => {
  test('carries config and data, skips the rest and says why, snapshots live databases', async () => {
    const home = fakeHome()
    const { archive, manifest } = await make(home)
    fakeHome.open?.close()
    expect(archive.endsWith('seeyourai-backup-2026-01-02T030405Z.tar.gz')).toBe(true)
    expect(manifest.created).toBe(T0.toISOString())
    expect((statSync(archive).mode & 0o777).toString(8)).toBe('600')
    const inside = manifest.files.map(f => f.path)
    expect(inside).toEqual(expect.arrayContaining(['config', 'bots/helperbot.env', 'auth/devices.json', 'data/helperbot/notes.txt', 'channels/helperbot/web/threads/voice.jsonl', 'data/helperbot/state.db', '.watchdog/small.log']))
    const skipped = Object.fromEntries(manifest.skipped.map(s => [s.path, s.reason]))
    expect(Object.keys(skipped)).toEqual(expect.arrayContaining(['bin', 'checkouts', 'signing', 'data/helperbot/browser', 'data/helperbot/node_modules', 'channels/helperbot/telegram/bot.pid', '.watchdog/tick.log', 'data/helperbot/big.bin', 'data/outside-link']))
    expect(skipped['data/outside-link']).toContain('symlink')
    expect(skipped['.watchdog/tick.log']).toContain('log over')
    expect(skipped['data/helperbot/big.bin']).toContain('size cap')
    expect(inside.some(p => p.includes('node_modules') || p.startsWith('signing') || p.includes('browser/') || p.endsWith('-wal'))).toBe(false)
    const db = manifest.files.find(f => f.path === 'data/helperbot/state.db')!
    expect(db.sqlite).toBe(true)
    const v = await verifyBackup(archive)
    expect(v.problems).toEqual([])
    expect(v.databasesChecked).toBe(1)
  })

  test('lists brains with remote (credentials stripped) and head, without copying them', async () => {
    const home = fakeHome()
    fakeHome.open?.close()
    const brain = join(home, 'brains', 'helperbot')
    mkdirSync(brain, { recursive: true })
    const g = (...a: string[]) => tar0(['git', '-C', brain, ...a])
    g('init', '-q'); g('config', 'user.email', 'a@example.com'); g('config', 'user.name', 'a'); writeFileSync(join(brain, 'AGENTS.md'), 'hi'); g('add', '.'); g('commit', '-qm', 'x')
    g('remote', 'add', 'origin', 'https://token123@example.com/demo/helperbot-brain.git')
    const { manifest } = await make(home)
    expect(manifest.brains).toHaveLength(1)
    expect(manifest.brains[0]!.remote).toBe('https://example.com/demo/helperbot-brain.git')
    expect(manifest.brains[0]!.head).toMatch(/^[0-9a-f]{40}$/)
    expect(manifest.files.some(f => f.path.startsWith('brains/'))).toBe(false)
    expect(manifest.skipped.some(s => s.path === 'brains')).toBe(false)
  })
})
const tar0 = (cmd: string[]) => { const r = Bun.spawnSync(cmd); if (r.exitCode !== 0) throw new Error(r.stderr.toString()) }

describe('verify', () => {
  test('a changed file is a hash mismatch', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const x = tmp('x')
    tar(['-xzf', archive, '-C', x])
    writeFileSync(join(x, 'files', 'config'), 'TELEGRAM_ADMIN_CHAT_ID=2000\n')
    const bad = join(tmp('o'), 'bad.tar.gz')
    tar(['-czf', bad, '-C', x, 'manifest.json', 'files'])
    const r = await verifyBackup(bad)
    expect(r.ok).toBe(false)
    expect(r.problems).toEqual(expect.arrayContaining(['hash mismatch: config']))
  })

  test('a file the manifest does not list is reported', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const x = tmp('x')
    tar(['-xzf', archive, '-C', x])
    writeFileSync(join(x, 'files', 'extra.txt'), 'surprise')
    const bad = join(tmp('o'), 'bad.tar.gz')
    tar(['-czf', bad, '-C', x, 'manifest.json', 'files'])
    expect((await verifyBackup(bad)).problems).toContain('in the archive but not in the manifest: extra.txt')
  })

  test('a missing archive and a non-archive are reported, not thrown', async () => {
    expect((await verifyBackup(join(tmp('o'), 'none.tar.gz'))).ok).toBe(false)
    const junk = join(tmp('o'), 'junk.tar.gz'); writeFileSync(junk, 'not a tar')
    expect((await verifyBackup(junk)).ok).toBe(false)
  })
})

// A tar built by hand, so entries can be names `tar` itself would never write.
function rawTar(entries: { name: string; body?: string; type?: string; link?: string; owner?: string }[]): Buffer {
  const blocks: Buffer[] = []
  for (const e of entries) {
    const body = Buffer.from(e.body ?? '')
    const h = Buffer.alloc(512)
    h.write(e.name, 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116)
    h.write(body.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136)
    h.write('        ', 148); h.write(e.type ?? '0', 156); if (e.link) h.write(e.link, 157); h.write('ustar\0' + '00', 257); if (e.owner) { h.write(e.owner, 265); h.write(e.owner, 297) }
    let sum = 0; for (const b of h) sum += b
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return Buffer.concat(blocks)
}
const rawArchive = (entries: Parameters<typeof rawTar>[0]) => { const p = join(tmp('raw'), 'evil.tar.gz'); writeFileSync(p, gzipSync(rawTar(entries))); return p }

describe('traversal', () => {
  test('names that escape are recognised', () => {
    for (const n of ['../x', 'files/../../x', '/etc/passwd', 'a/../../b']) expect(unsafeName(n)).not.toBeNull()
    for (const n of ['files/config', 'manifest.json', 'files/data/a b.txt']) expect(unsafeName(n)).toBeNull()
  })

  test.each([
    ['dot-dot', [{ name: '../escaped.txt', body: 'x' }]],
    ['absolute', [{ name: '/private/tmp/backup-test-absolute.txt', body: 'x' }]],
    ['symlink out', [{ name: 'files/link', type: '2', link: '/etc' }]],
  ])('%s entries stop verify and restore, and nothing is written', async (_n, entries) => {
    const evil = rawArchive(entries)
    const r = await verifyBackup(evil)
    expect(r.ok).toBe(false)
    expect(r.problems.join('\n')).toContain('unsafe entry')
    const target = join(tmp('t'), 'staging')
    await expect(restoreBackup(evil, target, [])).rejects.toThrow(/did not verify/)
    expect(existsSync(target)).toBe(false)
    expect(existsSync('/private/tmp/backup-test-absolute.txt')).toBe(false)
  })

  test('a manifest that names an escaping path is refused', async () => {
    const m = { kind: 'seeyourai-backup', format: 1, version: 'x', created: 'x', skipped: [], brains: [], files: [{ path: '../../x', size: 1, sha256: createHash('sha256').update('x').digest('hex') }] }
    const r = await verifyBackup(rawArchive([{ name: 'manifest.json', body: JSON.stringify(m) }]))
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('unsafe path')
  })
})

describe('restore', () => {
  test('writes the files into a new folder and reports; the source home is untouched', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const target = join(tmp('t'), 'staging')
    const r = await restoreBackup(archive, target, [home])
    expect(r.filesRestored).toBeGreaterThan(5)
    expect(readFileSync(join(r.target, 'config'), 'utf8')).toBe('TELEGRAM_ADMIN_CHAT_ID=1000\n')
    expect(existsSync(join(r.target, 'manifest.json'))).toBe(true)
    expect(existsSync(join(r.target, 'bin'))).toBe(false)
    const db = new Database(join(r.target, 'data/helperbot/state.db'), { readonly: true })
    expect(db.query('SELECT v FROM t').get()).toEqual({ v: 'demo' })
    db.close()
  })

  test('an existing folder is refused, even an empty one; restore makes the folder itself at mode 700', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    await expect(restoreBackup(archive, tmp('empty'), [home])).rejects.toThrow(/already exists/)
    const target = join(tmp('t'), 'staging')
    const r = await restoreBackup(archive, target, [home])
    expect((statSync(r.target).mode & 0o777).toString(8)).toBe('700')
    expect((statSync(join(r.target, 'config')).mode & 0o077)).toBe(0)
  })

  test('refuses the live home, a folder inside it, a folder holding it, and a non-empty folder', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    expect(await refuseTarget(home, [home])).toContain('inside the live home')
    expect(await refuseTarget(join(home, 'new'), [home])).toContain('inside the live home')
    expect(await refuseTarget(join(home, '..'), [home])).toContain('contains the live home')
    const full = tmp('full'); writeFileSync(join(full, 'a'), 'a')
    expect(await refuseTarget(full, [])).toContain('already exists')
    const file = join(tmp('f'), 'file'); writeFileSync(file, 'x')
    expect(await refuseTarget(file, [])).toContain('already exists')
    const viaLink = join(tmp('l'), 'link'); symlinkSync(home, viaLink)
    expect(await refuseTarget(join(viaLink, 'x'), [home])).toContain('inside the live home')
    await expect(restoreBackup(archive, home, [home])).rejects.toThrow(/live home/)
    await expect(restoreBackup(archive, full, [home])).rejects.toThrow(/already exists/)
    expect(readFileSync(join(full, 'a'), 'utf8')).toBe('a')
  })

  test('a corrupted archive restores nothing', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const x = tmp('x'); tar(['-xzf', archive, '-C', x])
    writeFileSync(join(x, 'files', 'bots/helperbot.env'), 'tampered')
    const bad = join(tmp('o'), 'bad.tar.gz'); tar(['-czf', bad, '-C', x, 'manifest.json', 'files'])
    const target = join(tmp('t'), 'staging')
    await expect(restoreBackup(bad, target, [home])).rejects.toThrow(/hash mismatch/)
    expect(existsSync(target)).toBe(false)
  })
})

describe('review findings', () => {
  test('1: --out inside the home is refused (also via a symlink); earlier archives are skipped, not packed', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    await expect(createBackup({ home, outDir: join(home, 'data'), version: 'x', now: () => T0 })).rejects.toThrow(/inside the home/)
    await expect(createBackup({ home, outDir: join(home, 'new-folder'), version: 'x', now: () => T0 })).rejects.toThrow(/inside the home/)
    const link = join(tmp('l'), 'to-home'); symlinkSync(home, link)
    await expect(createBackup({ home, outDir: link, version: 'x', now: () => T0 })).rejects.toThrow(/inside the home/)
    expect(existsSync(join(home, 'new-folder'))).toBe(false)
    writeFileSync(join(home, 'seeyourai-backup-2025-01-01T000000Z.tar.gz'), 'old')
    const { manifest } = await make(home)
    expect(manifest.files.some(f => f.path.includes('seeyourai-backup-'))).toBe(false)
    expect(manifest.skipped.some(s => s.path === 'seeyourai-backup-2025-01-01T000000Z.tar.gz' && s.reason.includes('earlier backup'))).toBe(true)
  })

  test('2: an existing archive path (file or symlink) is never overwritten or followed', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const out = tmp('out')
    const name = join(out, 'seeyourai-backup-2026-01-02T030405Z.tar.gz')
    writeFileSync(name, 'precious')
    await expect(createBackup({ home, outDir: out, version: 'x', now: () => T0 })).rejects.toThrow(/already exists/)
    expect(readFileSync(name, 'utf8')).toBe('precious')
    const victim = join(tmp('v'), 'victim'); writeFileSync(victim, 'keep')
    const out2 = tmp('out2'); symlinkSync(victim, join(out2, 'seeyourai-backup-2026-01-02T030405Z.tar.gz'))
    await expect(createBackup({ home, outDir: out2, version: 'x', now: () => T0 })).rejects.toThrow(/already exists/)
    expect(readFileSync(victim, 'utf8')).toBe('keep')
    const ok = await createBackup({ home, outDir: tmp('out3'), version: 'x', now: () => T0 })
    expect((statSync(ok.archive).mode & 0o777).toString(8)).toBe('600')
  })

  test('3: restore never writes through a symlink and refuses a symlink target into the live home', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const viaLink = join(tmp('l'), 'link'); symlinkSync(home, viaLink)
    await expect(restoreBackup(archive, viaLink, [home])).rejects.toThrow()
    const outside = tmp('outside'); const parent = tmp('p')
    symlinkSync(outside, join(parent, 'dangling'))
    await expect(restoreBackup(archive, join(parent, 'dangling'), [home])).rejects.toThrow(/already exists/)
    expect(Bun.spawnSync(['ls', outside]).stdout.toString()).toBe('')
  })

  test('4: a live database in WAL mode is snapshotted through a read-only connection', async () => {
    const home = fakeHome()
    fakeHome.open!.run("INSERT INTO t (v) VALUES ('live row')") // still open, rows may sit in the WAL
    const { archive, manifest } = await make(home)
    fakeHome.open?.close()
    expect(manifest.skipped.some(s => s.path.endsWith('state.db'))).toBe(false)
    const r = await restoreBackup(archive, join(tmp('t'), 'staging'), [home])
    const db = new Database(join(r.target, 'data/helperbot/state.db'), { readonly: true })
    expect((db.query('SELECT count(*) AS n FROM t').get() as { n: number }).n).toBe(2)
    db.close()
  })

  test('5: an archive that unpacks far beyond its manifest is refused before unpacking', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const { archive } = await make(home)
    const x = tmp('x'); tar(['-xzf', archive, '-C', x])
    writeFileSync(join(x, 'files', 'bomb.bin'), Buffer.alloc(300000))
    const bad = join(tmp('o'), 'bad.tar.gz'); tar(['-czf', bad, '-C', x, 'manifest.json', 'files'])
    const r = await verifyBackup(bad, tmpdir(), false, 100000)
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('limit')
    expect(r.dir).toBeNull()
    expect((await verifyBackup(archive, tmpdir(), false, 100000000)).ok).toBe(true)
  })

  test('6: remote URLs lose credentials; an unparseable one is blanked', async () => {
    expect(stripCredentials('https://user:pw@example.com/a/b.git')).toBe('https://example.com/a/b.git')
    expect(stripCredentials('https://tok@example.com/a/b.git?x=1#f')).toBe('https://example.com/a/b.git')
    expect(stripCredentials('git@example.com:demo/helperbot.git')).toBe('git@example.com:demo/helperbot.git')
    expect(stripCredentials('not a url with secret:pw@host')).toBe('[redacted]')
    expect(stripCredentials('/Volumes/demo-disk/helperbot-brain.git')).toBe('/Volumes/demo-disk/helperbot-brain.git')
    expect(stripCredentials('~/remotes/helperbot-brain.git')).toBe('~/remotes/helperbot-brain.git')
    expect(stripCredentials('/odd/user:pw@path')).toBe('[redacted]')
  })

  test('7: an entry outside files/ and manifest.json is an error', async () => {
    const m = { kind: 'seeyourai-backup', format: 1, version: 'x', created: 'x', skipped: [], brains: [], files: [] }
    const r = await verifyBackup(rawArchive([{ name: 'manifest.json', body: JSON.stringify(m) }, { name: 'extra/notes.txt', body: 'x' }]))
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('outside files/')
  })

  test('5b: owner names with spaces cannot hide sizes; the size is counted from the bytes', async () => {
    const m = { kind: 'seeyourai-backup', format: 1, version: 'x', created: 'x', skipped: [], brains: [], files: [] }
    const evil = rawArchive([
      { name: 'manifest.json', body: JSON.stringify(m), owner: 'Demo User Name' },
      { name: 'files/big.bin', body: '\0'.repeat(70 * 1024 * 1024), owner: 'Demo User Name' },
    ])
    const r = await verifyBackup(evil)
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('limit')
    expect(r.dir).toBeNull()
  })

  test('2b: a dangling symlink at the archive path is not followed, and no archive is made through it', async () => {
    const home = fakeHome(); fakeHome.open?.close()
    const out = tmp('out'); const target = join(tmp('t'), 'created-by-follow')
    symlinkSync(target, join(out, 'seeyourai-backup-2026-01-02T030405Z.tar.gz'))
    await expect(createBackup({ home, outDir: out, version: 'x', now: () => T0 })).rejects.toThrow(/already exists/)
    expect(existsSync(target)).toBe(false)
  })
})
