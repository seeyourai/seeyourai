// A repo job that runs out of time hands back what it had not committed, marked unfinished (src/workers/job-unfinished.ts),
// and is told some minutes before. Real git in temp folders, a stand-in for Claude Code, an invented agent; no model, no network.

import { describe, expect, test } from 'bun:test'
import { chmod, link, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { copiesWorld, git, gitHere } from './helpers/copies.ts'
import { mkdtemp } from './tmp.ts'
import { commitsReadyLine, fetchJobBundle, makeJobBundle, makeUnfinishedBundle, type BundleGit } from '../src/workers/job-bundle.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { noticeText } from '../src/workers/job-notice.ts'
import { CANCEL_GRACE_MS } from '../src/workers/job-store.ts'
import { HEARTBEAT_MS } from '../src/workers/worker-kit.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { UNFINISHED_MAX_FILES } from '../src/workers/job-unfinished.ts'
import { runJob, timeWarning, UNFINISHED_BY_MS } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps } from '../src/workers/worker-types.ts'

const ID = 'j-unfinished01'

async function checkout() {
  const root = await mkdtemp(join(tmpdir(), 'syai-unfinished-'))
  const dir = join(root, 'job')
  await mkdir(dir)
  await git(dir, 'init', '-q')
  await writeFile(join(dir, '.gitignore'), 'ignored.txt\n')
  await writeFile(join(dir, 'a.txt'), 'one\n')
  await writeFile(join(dir, 'gone.txt'), 'bye\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-q', '-m', 'first')
  const base = await git(dir, 'rev-parse', 'HEAD')
  const origin = join(root, 'origin')
  await git(root, 'clone', '-q', '--no-hardlinks', dir, origin)
  const put = (name: string, text: string) => writeFile(join(dir, name), text)
  const commit = async () => { await put('done.txt', 'committed\n'); await git(dir, 'add', 'done.txt'); await git(dir, 'commit', '-q', '-m', 'the job\'s own') }
  const where = { jobDir: dir, jobId: ID, baseSha: base, outFile: join(root, 'out.bundle'), git: gitHere }
  const bundle = (o: Partial<Parameters<typeof makeUnfinishedBundle>[0]> = {}) => makeUnfinishedBundle({ ...where, timeoutSec: 60, ms: 20_000, ...o })
  const own = () => makeJobBundle(where)
  /** What came back, fetched into another checkout: the files of its last commit, and its subjects. */
  const back = async () => {
    expect(await fetchJobBundle({ bundleFile: join(root, 'out.bundle'), jobId: ID, repoDir: origin })).toMatchObject({ ok: true })
    return {
      files: (await git(origin, 'ls-tree', '-r', '--name-only', `job/${ID}`)).split('\n'),
      subjects: (await git(origin, 'log', '--format=%s', `${base}..job/${ID}`)).split('\n'),
      show: (path: string) => git(origin, 'show', `job/${ID}:${path}`),
    }
  }
  return { root, dir, base, put, commit, bundle, own, back }
}

describe('the unfinished commit', () => {
  test('one last commit with the changes and new files git does not ignore; the checkout is not written', async () => {
    const t = await checkout()
    await t.commit()
    await t.put('a.txt', 'two\n')
    await rm(join(t.dir, 'gone.txt'))
    await t.put('new.txt', 'new\n')
    await t.put('ignored.txt', 'no\n')
    await mkdir(join(t.dir, '.seeyourai-tmp'))
    await t.put('.seeyourai-tmp/cache', 'no\n')
    await mkdir(join(t.dir, 'nested'))
    await git(join(t.dir, 'nested'), 'init', '-q')
    await t.put('nested/x', 'x\n')
    const before = await git(t.dir, 'status', '--porcelain')
    const head = await git(t.dir, 'rev-parse', 'HEAD')
    expect(await t.bundle()).toMatchObject({ kind: 'ok', commits: 2, unfinished: true, stat: { files: 4 } })
    const got = await t.back()
    expect(got.subjects).toEqual(['Unfinished: the job ran out of time', 'the job\'s own'])
    expect(got.files).toEqual(['.gitignore', 'a.txt', 'done.txt', 'new.txt'])
    expect(await got.show('a.txt')).toBe('two')
    expect(await git(t.dir, 'status', '--porcelain')).toBe(before)
    expect(await git(t.dir, 'rev-parse', 'HEAD')).toBe(head)
  })

  test('with no commit of its own, the unfinished one comes back alone; a clean checkout adds none', async () => {
    const t = await checkout()
    expect(await t.bundle()).toEqual({ kind: 'none' })
    await t.commit()
    expect(await t.bundle()).toEqual({ kind: 'none' })
    const u = await checkout()
    await u.put('new.txt', 'new\n')
    expect(await u.bundle()).toMatchObject({ kind: 'ok', commits: 1, unfinished: true })
  })

  test('without the time limit (a cancel, a pack while it runs) nothing uncommitted goes along', async () => {
    const t = await checkout()
    await t.commit()
    await t.put('new.txt', 'new\n')
    expect(await t.own()).toMatchObject({ kind: 'ok', commits: 1 })
    expect((await t.back()).files).not.toContain('new.txt')
  })

  const fakeKey = `ghp_${'A1b2'.repeat(9)}`
  test.each<[string, (dir: string) => Promise<unknown>, RegExp]>([
    ['a secret file by name', d => writeFile(join(d, '.env'), 'A=1\n'), /secret file by its name|secret files by their names/],
    ['a secret in a new file', d => writeFile(join(d, 'notes.md'), `${fakeKey}\n`), /holds a secret: "notes.md" \(GitHub token\)/],
    ['a secret in a changed file', d => writeFile(join(d, 'a.txt'), `one\n${fakeKey}\n`), /holds a secret: "a.txt"/],
    ['a hard link', async d => { await writeFile(join(d, '..', 'outside'), 'private\n'); await link(join(d, '..', 'outside'), join(d, 'l.txt')) }, /hard link/],
    ['too much', d => writeFile(join(d, 'big.bin'), Buffer.alloc(200_000, 1)), /over the .* MB limit/],
    ['a secret after a carriage return and a diff header', d => writeFile(join(d, 'notes.md'), `one\rdiff --git a/x b/x\n${fakeKey}\n`), /holds a secret: "notes.md"/],
    ['too many files', async d => { await mkdir(join(d, 'many')); for (let i = 0; i <= UNFINISHED_MAX_FILES; i++) await writeFile(join(d, 'many', `${i}`), '') }, /5001 files were not committed, over the limit of 5000/],
    ['an exclude list too large to read', d => writeFile(join(d, '.git', 'info', 'exclude'), '#'.repeat(300_000)), /exclude is too large/],
  ])('a check refuses it (%s), and the reason is said without the secret', async (_what, make, why) => {
    const t = await checkout()
    await t.commit()
    await make(t.dir)
    const made = await t.bundle({ maxBytes: 100_000 })
    expect(made).toEqual({ kind: 'left', why: expect.stringMatching(why) })
    expect(JSON.stringify(made)).not.toContain(fakeKey)
    expect(await t.own()).toMatchObject({ kind: 'ok', commits: 1 })
  })

  test('a tracked .env that changed is refused too; one that did not change is no reason', async () => {
    const t = await checkout()
    await t.put('.env', '')
    await git(t.dir, 'add', '-f', '.env')
    await git(t.dir, 'commit', '-q', '-m', 'an empty one')
    await t.put('new.txt', 'new\n')
    expect(await t.bundle()).toMatchObject({ kind: 'ok', unfinished: true })
    await t.put('.env', 'A=1\n')
    expect(await t.bundle()).toMatchObject({ kind: 'left', why: expect.stringContaining('".env" is a secret file by its name') })
  })

  const utf16 = (s: string, big = false) => { const b = Buffer.from(`\ufeff${s}`, 'utf16le'); return big ? b.swap16() : b }
  test.each<[string, string, string | Buffer, RegExp]>([
    ['.npmrc', '.npmrc', 'a=1\n', /secret file by its name/],
    ['.netrc, in a folder', 'd/.netrc', 'a\n', /secret file by its name/],
    ['.git-credentials', '.git-credentials', 'a\n', /secret file by its name/],
    ['.envrc', '.envrc', 'a\n', /secret file by its name/],
    ['AWS credentials', 'd/.aws/credentials', 'a\n', /secret file by its name/],
    ['an OAuth token', 'n', `gho_${'A1b2'.repeat(9)}`, /GitHub token/],
    ['an app token', 'n', `ghs_${'A1b2'.repeat(9)}`, /GitHub token/],
    ['an xAI key', 'n', `xai-${'A1b2'.repeat(20)}`, /xAI key/],
    ['a Google key', 'n', `AIza${'A1b2-'.repeat(7)}`, /Google API key/],
    ['UTF-16, little end first', 'n', utf16(`\u6141${fakeKey}\u6141`), /GitHub token/],
    ['UTF-16, big end first', 'n', utf16(`\u6141${fakeKey}\u6141`, true), /GitHub token/],
    ['two bytes a letter with no mark', 'n', Buffer.from(fakeKey, 'utf16le'), /GitHub token/],
    ['a word, a NUL byte, then a token', 'n', `user\0${fakeKey}\0x`, /GitHub token/],
    ['UTF-16 with no mark, right after a letter of another script', 'n', utf16(`\u6141${fakeKey}`).subarray(2), /GitHub token/],
    ['a token across two pieces', 'n', `${' '.repeat(4 * 1024 * 1024 - 5)}${fakeKey}`, /GitHub token/],
    ['more secrets than are looked for', 'n', Array.from({ length: 1001 }, (_, i) => `ghp_${'A1b2'.repeat(5)}${i}`).join('\n'), /over 1000 of them/],
    ['plain text behind a false UTF-16 mark', 'n', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(fakeKey)]), /GitHub token/],
    ['a key this job was given', 'n', 'x demo-given-key-42 y', /a secret this job was given/],
  ])('it is refused for %s', async (_what, name, text, why) => {
    const t = await checkout()
    await mkdir(join(t.dir, 'd', '.aws'), { recursive: true })
    await writeFile(join(t.dir, name), text)
    const made = await t.bundle({ secrets: ['', 'demo-given-key-42'] })
    expect(made).toEqual({ kind: 'left', why: expect.stringMatching(why) })
    expect(JSON.stringify(made)).not.toContain('demo-given-key-42')
  })

  /** What git gives back in all, and the bundle. */
  const counted = async (t: Awaited<ReturnType<typeof checkout>>, o: Parameters<typeof t.bundle>[0] = {}) => {
    let bytes = 0
    const made = await t.bundle({ ...o, git: async (args, c) => { const r = await gitHere(args, c); bytes += r.stdout.length; return r } })
    return { made, bytes }
  }
  test('what was deleted is not read, and what a file held before only when it matters, up to a limit', async () => {
    const t = await checkout()
    const old = `${fakeKey}\n${'x'.repeat(100_000)}\n`
    await t.put('big.txt', old)
    await t.put('keeps.txt', old)
    await t.put('plain.txt', 'y'.repeat(100_000))
    await git(t.dir, 'add', '.')
    await git(t.dir, 'commit', '-q', '-m', 'the job\'s own')
    await rm(join(t.dir, 'big.txt'))
    await t.put('plain.txt', 'short\n')
    const gone = await counted(t)
    expect(gone.made).toMatchObject({ kind: 'ok', unfinished: true })
    expect(gone.bytes).toBeLessThan(20_000)
    // It held this secret before: no news, when that can be read.
    await t.put('keeps.txt', `${fakeKey}\nshort\n`)
    expect(await t.bundle()).toMatchObject({ kind: 'ok' })
    const small = await counted(t, { limits: { old: 50_000 } })
    expect(small.made).toMatchObject({ kind: 'left', why: expect.stringContaining('"keeps.txt" (GitHub token)') })
    expect(small.bytes).toBeLessThan(20_000)
  })

  test('what files held before is read up to a limit for all of them, one that was over its own is not counted', async () => {
    const t = await checkout()
    const names = ['1', '2', '3', '4']
    for (const n of names) await t.put(n, `${fakeKey}${n}\n${'x'.repeat(10_000)}\n`)
    await git(t.dir, 'add', '.')
    await git(t.dir, 'commit', '-q', '-m', 'the job\'s own')
    for (const n of names) await t.put(n, `${fakeKey}${n}\nshort\n`)
    expect(await t.bundle({ limits: { oldTotal: 50_000 } })).toMatchObject({ kind: 'ok' })
    expect(await t.bundle({ limits: { oldTotal: 30_000 } })).toMatchObject({ kind: 'left', why: expect.stringContaining('held too much before to tell a new secret from an old one') })
    // A secret that only moved between files is new where it is now.
    await t.put('1', `${fakeKey}2\n`)
    expect(await t.bundle()).toMatchObject({ kind: 'left', why: expect.stringContaining('"1" (GitHub token)') })
  })

  test('files in too many folders are refused', async () => {
    const t = await checkout()
    await mkdir(join(t.dir, 'a', 'b', 'c', 'd'), { recursive: true })
    await t.put('a/b/c/d/x', 'x\n')
    expect(await t.bundle({ limits: { folders: 10 } })).toMatchObject({ kind: 'ok' })
    expect(await t.bundle({ limits: { folders: 3 } })).toEqual({ kind: 'left', why: 'the files are in more than 3 folders' })
  })

  test('one secret in many files counts for each, so what is kept stays small', async () => {
    const t = await checkout()
    for (let i = 0; i < 11; i++) await t.put(`same-${i}`, Array.from({ length: 100 }, (_, n) => `ghp_${'A1b2'.repeat(5)}${n}`).join('\n'))
    expect(await t.bundle()).toMatchObject({ kind: 'left', why: expect.stringContaining('over 1000 of them') })
  })

  test('a git call that says too much is ended, and that is the reason', async () => {
    const t = await checkout()
    for (let i = 0; i < 100; i++) await t.put(`a-file-with-a-long-name-${i}`, '')
    expect(await t.bundle({ limits: { capture: 2_000 } })).toEqual({ kind: 'left', why: expect.stringContaining('there is too much of it: git ls-files gave more than') })
    expect(await execCapture(['sh', '-c', 'yes; exit 0'], { maxBytes: 1000 })).toMatchObject({ code: expect.any(Number), stdout: '', over: true })
    expect(await execCapture(['sh', '-c', 'yes >&2'], { maxBytes: 1000 })).toMatchObject({ over: true })
    expect(await execCapture(['printf', ' a '], { maxBytes: 3 })).toEqual({ code: 0, stdout: 'a', stderr: '' })
  })

  test('the worker\'s own folders never come along, also when the repo\'s .gitignore brings them back or they are tracked', async () => {
    const t = await checkout()
    const ours = ['.seeyourai-tmp', '.claude/.cc-writes']
    await t.put('.gitignore', '!.seeyourai-*/\n!.claude/.cc-writes/\n!*\n')
    for (const d of ours) { await mkdir(join(t.dir, d), { recursive: true }); await t.put(`${d}/tracked`, '1\n') }
    await git(t.dir, 'add', '-f', '.')
    await git(t.dir, 'commit', '-q', '-m', 'the job\'s own')
    for (const d of ours) { await t.put(`${d}/tracked`, '22\n'); await t.put(`${d}/x.log`, 'x\n') }
    expect(await t.bundle()).toEqual({ kind: 'none' })
    await t.put('new.txt', 'new\n')
    expect(await t.bundle()).toMatchObject({ kind: 'ok', stat: { files: 4 } })
    const got = await t.back()
    expect(got.files.filter(f => f.endsWith('x.log'))).toEqual([])
    expect(await got.show('.seeyourai-tmp/tracked')).toBe('1')
  })

  test('nothing of a repository inside the checkout is run or taken, and a submodule\'s pointer stays as it was', async () => {
    const t = await checkout()
    const marker = join(t.root, 'ran')
    /** A repository whose settings run a program when git looks at its files. */
    const planted = async (name: string) => {
      const at = join(t.dir, name)
      await mkdir(at)
      await git(at, 'init', '-q')
      await writeFile(join(at, 'f'), 'one\n')
      await writeFile(join(at, '.gitattributes'), '* filter=x\n')
      await git(at, 'add', '.')
      await git(at, 'commit', '-q', '-m', 'inner')
      await writeFile(join(at, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[filter "x"]\n\tclean = touch ${marker}; cat\n`)
      await writeFile(join(at, 'f'), 'two\n') // the same size, so only its content can say that it changed
      return git(at, 'rev-parse', 'HEAD')
    }
    const sha = await planted('sub')
    await git(t.dir, 'update-index', '--add', '--cacheinfo', `160000,${sha},sub`)
    await git(t.dir, 'update-index', '--add', '--cacheinfo', `160000,${sha},bare/link`) // one with no checkout
    await git(t.dir, 'commit', '-q', '-m', 'the job\'s own')
    await planted('loose')
    await rm(join(t.dir, 'gone.txt'))
    await planted('gone.txt') // where a file was
    await mkdir(join(t.dir, 'bare', 'link'), { recursive: true })
    await t.put('bare/link/x', 'x\n')
    await t.put('new.txt', 'new\n')
    await rm(marker, { force: true })
    // The two pointers of its own commit, and new.txt. What is left out is named; a submodule is not.
    expect(await t.bundle()).toMatchObject({ kind: 'ok', commits: 2, stat: { files: 3 }, skipped: '"loose", "gone.txt"' })
    expect(await lstat(marker).catch(() => null)).toBeNull()
    const got = await t.back()
    expect(got.files).toEqual(['.gitignore', 'a.txt', 'bare/link', 'gone.txt', 'new.txt', 'sub'])
    expect(await git(join(t.root, 'origin'), 'ls-tree', `job/${ID}`, 'sub')).toBe(`160000 commit ${sha}\tsub`)
    expect(await git(join(t.root, 'origin'), 'diff', '--name-only', `job/${ID}~1`, `job/${ID}`)).toBe('new.txt')
  })

  test('new files beside an empty .git are named, also when there is nothing else', async () => {
    const t = await checkout()
    await mkdir(join(t.dir, 'e', '.git'), { recursive: true })
    await mkdir(join(t.dir, 'e', 'deep'))
    await t.put('e/deep/work.txt', 'work\n')
    expect(await t.bundle()).toEqual({ kind: 'none', skipped: '"e"' })
  })

  test('a tracked folder that became a repository of its own: its changed and deleted files are named, not lost without a word', async () => {
    for (const change of ['edit', 'delete'] as const) {
      const t = await checkout()
      await mkdir(join(t.dir, 'lib', 'deep'), { recursive: true })
      await t.put('lib/deep/x', 'x\n')
      await git(t.dir, 'add', 'lib')
      await t.commit()
      await git(join(t.dir, 'lib'), 'init', '-q')
      if (change === 'edit') await t.put('lib/deep/x', 'changed\n')
      else await rm(join(t.dir, 'lib', 'deep', 'x'))
      expect([change, await t.bundle()]).toEqual([change, { kind: 'none', skipped: '"lib"' }])
    }
  })

  test('a sparse checkout: files that were never written are not sent as deleted', async () => {
    const t = await checkout()
    await mkdir(join(t.dir, 'kept'))
    await t.put('kept/x', 'x\n')
    await git(t.dir, 'add', 'kept')
    await t.commit()
    await git(t.dir, 'sparse-checkout', 'set', '--no-cone', '/kept/')
    await t.put('kept/x', 'changed\n')
    expect(await t.bundle()).toEqual({ kind: 'left', why: expect.stringContaining('sparse checkout') })
  })

  test('a folder that became a file or a link, and names git would read as patterns', async () => {
    const t = await checkout()
    await mkdir(join(t.dir, 'd'))
    await t.put('d/x', 'x\n')
    await t.put('e', 'e\n')
    await git(t.dir, 'add', '.')
    await git(t.dir, 'commit', '-q', '-m', 'the job\'s own')
    await rm(join(t.dir, 'd'), { recursive: true })
    await symlink('a.txt', join(t.dir, 'd'))
    await rm(join(t.dir, 'e'))
    await mkdir(join(t.dir, 'e'))
    await t.put('e/y', 'y\n')
    await t.put('*', 'star\n')
    await t.put(':(top)', 'colon\n')
    expect(await t.bundle()).toMatchObject({ kind: 'ok', commits: 2 })
    expect((await t.back()).files).toEqual(['*', '.gitignore', ':(top)', 'a.txt', 'd', 'e/y', 'gone.txt'])
  })

  test('the empty files a Linux sandbox leaves are not the job\'s work; the same names with something in them are', async () => {
    const t = await checkout()
    await mkdir(join(t.dir, '.claude'))
    for (const n of ['.bashrc', '.gitconfig', '.mcp.json', '.claude/settings.json', 'HEAD']) await t.put(n, '')
    expect(await t.bundle()).toEqual({ kind: 'none' })
    await t.put('.mcp.json', '{}\n')
    await t.put('empty.txt', '')
    expect(await t.bundle()).toMatchObject({ kind: 'ok' })
    expect((await t.back()).files).toEqual(['.gitignore', '.mcp.json', 'a.txt', 'empty.txt', 'gone.txt'])
  })

  test('what the checkout\'s own exclude list names stays out', async () => {
    const t = await checkout()
    await writeFile(join(t.dir, '.git', 'info', 'exclude'), '/tool-cache/\n')
    await mkdir(join(t.dir, 'tool-cache'))
    await t.put('tool-cache/x', 'x\n')
    expect(await t.bundle()).toEqual({ kind: 'none' })
    await t.put('new.txt', 'new\n')
    await t.bundle()
    expect((await t.back()).files).not.toContain('tool-cache/x')
  })

  test('it is bounded in time', async () => {
    const t = await checkout()
    await t.commit()
    await t.put('new.txt', 'new\n')
    // The time may be up before the first git call or during it: one tick of the clock decides which, and the reason names the call then.
    const late = { kind: 'left', why: expect.stringContaining('it took too long') }
    expect(await t.bundle({ ms: 0 })).toEqual(late as never)
    // One git call that hangs is ended with the rest.
    const asked: number[] = []
    const slow: BundleGit = async (args, o) => { asked.push(o.timeoutMs ?? Infinity); if (args.includes('--others')) await Bun.sleep(Math.min(o.timeoutMs ?? 5_000, 5_000)); return gitHere(args, o) }
    const from = Date.now()
    expect(await t.bundle({ ms: 1_500, git: slow })).toEqual(late as never)
    expect(Date.now() - from).toBeLessThan(4_000)
    expect(Math.max(...asked)).toBeLessThanOrEqual(1_500)
  })
})

describe('the worker\'s side', () => {
  const INIT = '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.341"}'
  const COMMIT = 'echo done > done.txt; git add done.txt; git -c user.name=Demo -c user.email=demo@example.com -c commit.gpgsign=false commit -q -m more; echo half > half.txt'
  /** A stand-in that commits, leaves a file uncommitted, then waits to be stopped, writing down what it is told. */
  const waits = `${COMMIT}\nwhile read -r line; do printf '%s\\n' "$line" >> "$OUT/told"; done`

  async function run(body: string, o: { timeoutSec?: number; link?: Partial<JobLink>; job?: (w: Awaited<ReturnType<typeof copiesWorld>>) => Promise<object> } = {}) {
    const w = await copiesWorld()
    const home = await mkdtemp(join(tmpdir(), 'syai-unfinished-run-'))
    const claude = join(home, 'fake-claude')
    await writeFile(claude, `#!/bin/bash\nread -r task\necho '${INIT}'\nOUT=${JSON.stringify(home)}\nd=$(printf '%s\\n' "$@" | grep -o '"--dir","[^"]*"' | sed 's/.*,"//; s/"$//')\n${body}\n`)
    await chmod(claude, 0o755)
    const ended: Record<string, unknown>[] = []
    const bundles: { commits: number; unfinished?: true; subjects: string }[] = []
    const times: (number | undefined)[] = []
    const full: JobLink = {
      report: async () => ({ cancel: false }), finish: async b => { ended.push(b) }, tool: async () => ({ ok: true }),
      sendBundle: async b => {
        await git(w.src, 'fetch', '-q', b.file, '+refs/heads/job/j-unfinished01:refs/heads/seen')
        times.push(b.ms)
        bundles.push({ commits: b.commits, ...(b.unfinished ? { unfinished: true } : {}), subjects: await git(w.src, 'log', '--format=%s', `${w.base}..seen`) })
        return { ok: true }
      },
      ...o.link,
    }
    const every = (ms: number) => (fn: () => void) => { const t = setInterval(fn, ms); return () => clearInterval(t) }
    const d = { home, tailnet: {}, claudeBin: claude, userHome: home, botDirs: [], toolServer: ['/opt/demo/seeyourai', 'internal', 'job-tools'], env: { PATH: process.env.PATH, HOME: home }, beat: every(50), setupBeat: () => () => {}, bridgeEvery: every(10), allowLocalRepo: true, scanGit: gitHere, authKind: async () => undefined} as unknown as RunDeps
    await runJob({ id: ID, prompt: 'go', repo: w.src, timeoutSec: o.timeoutSec ?? 6, jobKey: 'k', unfinished: true, ...await o.job?.(w) } as never, full, d, () => {})
    const told = await readFile(join(home, 'told'), 'utf8').catch(() => '')
    return { home, ended, bundles, times, told, src: w.src }
  }

  test('it is told once before the limit, and at the limit what it had not committed comes back, marked', async () => {
    const r = await run(waits)
    expect(r.told.trim().split('\n')).toHaveLength(1)
    expect(r.told).toContain('[message from the job runner] Your time is nearly up')
    // The job's own commits go first, by themselves; then the same with one more on top, in the time that is left.
    expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }, { commits: 2, unfinished: true, subjects: 'Unfinished: the job ran out of time\nmore' }])
    expect(r.times[0]).toBeUndefined()
    expect(r.times[1]).toBeLessThan(UNFINISHED_BY_MS)
    expect(r.ended[0]).toMatchObject({ status: 'failed', reason: 'timed out after 6s' })
    expect(String(r.ended[0]!.result)).toContain('The last commit is UNFINISHED')
    expect(await lstat(join(r.home, 'jobs', ID)).catch(() => null)).toBeNull()
  }, 30_000)

  /** The primary counts from the claim, so it is usually the first to say the time is up. */
  const stopped = (more: { timedOut?: true }): Partial<JobLink> => ({ report: async b => ({ cancel: b.events.some(e => JSON.stringify(e).includes('ready')), ...more }) })
  const says = `${COMMIT}\necho '{"type":"assistant","message":{"content":[{"type":"text","text":"ready"}]}}'\nsleep 30`

  test('the primary saying the time limit ended it does the same; a cancel does not', async () => {
    const timed = await run(says, { timeoutSec: 600, link: stopped({ timedOut: true }) })
    expect(timed.bundles).toMatchObject([{ commits: 1 }, { commits: 2, unfinished: true }])
    expect(timed.ended[0]).toMatchObject({ status: 'failed' })
    const cancelled = await run(says, { timeoutSec: 600, link: stopped({}) })
    expect(cancelled.bundles).toEqual([{ commits: 1, subjects: 'more' }])
    expect(cancelled.ended[0]).toMatchObject({ status: 'cancelled' })
  }, 30_000)

  test('so does the inbox, which hears it first; a cancel there does not', async () => {
    const steered = async (more: { timedOut?: true }) => run(says, {
      timeoutSec: 600, job: async () => ({ steerable: true }),
      link: (() => {
        let up = false
        return {
          report: async (b: { events: unknown[] }) => { up ||= b.events.some(e => JSON.stringify(e).includes('ready')); return { cancel: false } },
          inbox: async () => { while (!up) await new Promise(r => setTimeout(r, 20)); return { messages: [], ended: true, ...more } },
        } as Partial<JobLink>
      })(),
    })
    const timed = await steered({ timedOut: true })
    expect(timed.bundles).toMatchObject([{ commits: 1 }, { commits: 2, unfinished: true }])
    expect(timed.ended[0]).toMatchObject({ status: 'failed', reason: 'timed out after 600s' })
    const cancelled = await steered({})
    expect(cancelled.bundles).toEqual([{ commits: 1, subjects: 'more' }])
    expect(cancelled.ended[0]).toMatchObject({ status: 'cancelled' })
  }, 30_000)

  test('a check that refuses it keeps the checkout and says where', async () => {
    const r = await run(`echo A=1 > .env\n${waits}`)
    expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }])
    expect(String(r.ended[0]!.result)).toContain('was left out')
    expect(String(r.ended[0]!.result)).toContain('The checkout was kept on')
    expect(await readFile(join(r.home, 'jobs', '.kept', ID, 'half.txt'), 'utf8')).toBe('half\n')
  }, 30_000)

  test('the kept checkout loses at once what can be made again', async () => {
    const r = await run(`echo node_modules/ >> .git/info/exclude; mkdir -p node_modules/pkg; echo x > node_modules/pkg/index.js; echo A=1 > .env\n${waits}`)
    expect(await readFile(join(r.home, 'jobs', '.kept', ID, 'half.txt'), 'utf8')).toBe('half\n')
    expect(await lstat(join(r.home, 'jobs', '.kept', ID, 'node_modules')).catch(() => null)).toBeNull()
    expect(await git(join(r.home, 'jobs', '.kept', ID), 'log', '-1', '--format=%s')).toContain('more')
  }, 30_000)

  test('a checkout that cannot be moved aside is left where it is, never deleted with the work in it', async () => {
    const r = await run(`echo taken > "$OUT/jobs/.kept"; echo A=1 > .env\n${waits}`)
    expect(String(r.ended[0]!.result)).toContain('could not be kept')
    expect(await readFile(join(r.home, 'jobs', ID, 'half.txt'), 'utf8')).toBe('half\n')
  }, 30_000)

  test('a folder with a .git of its own is left out: the rest comes back, and it says which and where it is kept', async () => {
    const r = await run(`mkdir -p tool/.git; echo mine > tool/work.txt\n${waits}`)
    expect(r.bundles).toMatchObject([{ commits: 1 }, { commits: 2, unfinished: true }])
    const said = String(r.ended[0]!.result)
    expect(said).toContain('The last commit is UNFINISHED')
    expect(said).toContain('Changes in "tool" did not come back')
    expect(said).toContain('The checkout was kept on')
    expect(await readFile(join(r.home, 'jobs', '.kept', ID, 'tool', 'work.txt'), 'utf8')).toBe('mine\n')
  }, 30_000)

  test('a job that had called done left it uncommitted on purpose', async () => {
    const call = `printf '%s' '{"tool":"done","summary":"x"}' > "$d/t" && mv "$d/t" "$d/req-00000000000000aa.json"; until [ -f "$d/res-00000000000000aa.json" ]; do sleep 0.02; done`
    const r = await run(`${call}\n${waits}`)
    expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }])
  }, 30_000)

  test('its own commits are safe whatever becomes of the unfinished one, and the time for that ends before the primary stops waiting', async () => {
    expect(HEARTBEAT_MS + UNFINISHED_BY_MS).toBeLessThanOrEqual(CANCEL_GRACE_MS - 10_000)
    const sent: number[] = []
    const r = await run(waits, { link: { sendBundle: async b => { sent.push(b.commits); return b.unfinished ? { ok: false, error: 'the job already ended' } : { ok: true } } } })
    expect(sent).toEqual([1, 2])
    expect(r.ended[0]).not.toHaveProperty('commitsLost')
    expect(String(r.ended[0]!.result)).toContain('1 commit came back')
    expect(String(r.ended[0]!.result)).toContain('was left out: it could not be sent (the job already ended). The checkout was kept on')
  }, 30_000)

  test('a primary that does not know the mark is not sent an unfinished commit', async () => {
    const r = await run(waits, { job: async () => ({ unfinished: undefined }) })
    expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }])
    expect(String(r.ended[0]!.result)).toContain('was left out: the primary runs an older version that does not know an unfinished commit. The checkout was kept on')
  }, 30_000)

  test('sent, and no answer came: it may be there, and that is what is said', async () => {
    const r = await run(waits, { link: { sendBundle: async b => { if (b.unfinished) throw new Error('The operation timed out.'); return { ok: true } } } })
    const said = String(r.ended[0]!.result)
    expect(said).toContain('it may or may not be there (The operation timed out.)')
    expect(said).toContain('The checkout was kept on')
    expect(said).not.toContain('left out')
  }, 30_000)

  test('a file that holds the job\'s own key is not sent', async () => {
    const r = await run(`echo demo-job-key-0042 > key.txt; ${waits}`, { job: async () => ({ jobKey: 'demo-job-key-0042' }) })
    expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }])
    expect(String(r.ended[0]!.result)).toContain('"key.txt" (a secret this job was given)')
  }, 30_000)

  test('nothing uncommitted is taken when the job\'s processes could not be listed', async () => {
    const path = process.env.PATH
    const bin = await mkdtemp(join(tmpdir(), 'syai-no-ps-'))
    await writeFile(join(bin, 'ps'), '#!/bin/sh\nexit 1\n')
    await chmod(join(bin, 'ps'), 0o755)
    process.env.PATH = `${bin}:${path}`
    try {
      const r = await run(waits)
      expect(r.bundles).toEqual([{ commits: 1, subjects: 'more' }])
      expect(String(r.ended[0]!.result)).toContain('was left out: this computer could not say whether something of the job still runs')
      expect(await readFile(join(r.home, 'jobs', '.kept', ID, 'half.txt'), 'utf8')).toBe('half\n')
    } finally { process.env.PATH = path }
  }, 30_000)

  const result = (text: string) => `echo '{"type":"result","subtype":"success","is_error":false,"result":"${text}"}'`
  test('a warning that comes as the job ends its turn does not replace its answer', async () => {
    const r = await run(`read -r line; ${result('All good. VERDICT: SHIP')}; ${result('Nothing more to commit.')}`)
    expect(r.ended[0]).toMatchObject({ status: 'done' })
    expect(String(r.ended[0]!.result)).toContain('VERDICT: SHIP')
    expect(String(r.ended[0]!.result)).not.toContain('Nothing more')
  }, 30_000)

  test('a message that came before the warning may be what a later answer is to: both answers are kept', async () => {
    let asked = 0
    const inbox: JobLink['inbox'] = async (_after, _wait, signal) => {
      if (!asked++) return { messages: [{ n: 1, text: 'Which file was it?' }], ended: false }
      await new Promise<void>(r => { if (signal?.aborted) r(); else signal?.addEventListener('abort', () => r()) })
      return { messages: [], ended: false }
    }
    const r = await run(`read -r message; read -r warning; ${result('All good. VERDICT: SHIP')}; ${result('It was a.txt.')}`, { link: { inbox }, job: async () => ({ steerable: true }) })
    expect(r.ended[0]).toMatchObject({ status: 'done', result: 'All good. VERDICT: SHIP\n\nIt was a.txt.' })
  }, 30_000)

  test('its input is closed at its result, also without an inbox, and a job that has answered is not warned', async () => {
    const r = await run(`${result('Over.')}\nwhile read -r line; do printf '%s\\n' "$line" >> "$OUT/told"; done; echo closed >> "$OUT/told"`, { timeoutSec: 20 })
    expect(r.told).toBe('closed\n')
    expect(r.ended[0]).toMatchObject({ status: 'done', result: 'Over.' })
  }, 30_000)

  test('a helper is not warned: its task is all it reads, and then its input ends', async () => {
    let bundle = Buffer.alloc(0)
    const start = async (w: Awaited<ReturnType<typeof copiesWorld>>) => {
      const commit = await w.commit('second')
      await git(w.src, 'update-ref', 'refs/heads/job/j-parent0001', commit)
      await git(w.src, 'bundle', 'create', join(w.home, 'start'), 'refs/heads/job/j-parent0001', '--not', w.base)
      bundle = await readFile(join(w.home, 'start'))
      return { ref: w.base, start: { parent: 'j-parent0001', commit } }
    }
    const r = await run('cat > "$OUT/told"; echo ended >> "$OUT/told"; sleep 30', { timeoutSec: 3, link: { fetchStart: async () => bundle }, job: start })
    expect(r.told).toEndWith('ended\n')
    expect(r.told).not.toContain('nearly up')
    expect(r.ended[0]).toMatchObject({ reason: 'timed out after 3s' })
  }, 30_000)

  test('the words of the warning', () => {
    expect(timeWarning(300_000)).toContain('about 5 minutes left')
    expect(timeWarning(30_000)).toContain('about 30 seconds left')
    expect(timeWarning(30_000)).toContain('Commit what works now')
  })
})

describe('the primary', () => {
  test('its heartbeat says the cancel is the time limit, and no reviewed commit lands after it', async () => {
    const t = await copiesWorld()
    await t.commit('second')
    const j = await t.start({ timeoutSec: 600 })
    await t.review(j, 'Fine.\nVERDICT: SHIP')
    for (let i = 0; i < 13; i++) { t.clock.t += 50_000; await t.jobs.report(j.id, LOCAL_WORKER, j.key, 1, []) }
    await t.jobs.sweepAll()
    expect(await t.jobs.report(j.id, LOCAL_WORKER, j.key, 1, [])).toMatchObject({ ok: true, job: { cancel: true, timedOut: true } })
    // The same on the line a job that takes `job say` waits on.
    const stored = join(t.home, 'jobs', `${j.id}.json`)
    await writeFile(stored, JSON.stringify({ ...JSON.parse(await readFile(stored, 'utf8')), steerable: true }))
    expect(await t.jobs.inbox(j.id, LOCAL_WORKER, j.key, 0)).toMatchObject({ ok: true, job: { ended: true, timedOut: true } })
    expect(await t.tool(j, { tool: 'land', title: 'A change', text: 'Why.' })).toMatchObject({ ok: false })
    expect((await t.job(j.id)).land).toBeUndefined()

    // The bundle of its end carries the mark, which status, the card and the notice then say.
    const file = join(t.home, 'end')
    await git(t.src, 'update-ref', `refs/heads/job/${j.id}`, 'HEAD')
    await git(t.src, 'bundle', 'create', file, `refs/heads/job/${j.id}`, '--not', t.base)
    const put = (commits: number, unfinished?: true) => t.jobs.putBundle(j.id, LOCAL_WORKER, j.key, { file }, commits, undefined, unfinished)
    expect(await put(1)).toMatchObject({ ok: true, job: { bundle: { commits: 1 } } })
    // The unfinished one takes the place of the job's own commits once, with exactly one more; nothing else does.
    expect(await put(2)).toMatchObject({ ok: false, status: 409 })
    expect(await put(1, true)).toMatchObject({ ok: false, status: 409 })
    expect(await put(2, true)).toMatchObject({ ok: true, job: { bundle: { commits: 2, unfinished: true } } })
    expect(await put(3, true)).toMatchObject({ ok: false, status: 409 })
    await t.finish(j, 'out of time', { status: 'failed' })
    const job = await t.job(j.id)
    expect(job).toMatchObject({ status: 'failed', bundle: { unfinished: true } })
    expect(commitsReadyLine(job.id, job.bundle!)).toContain('UNFINISHED')
    expect(noticeText({ job, kind: 'failed', events: [] })).toContain(`seeyourai job fetch ${job.id} (the last commit is UNFINISHED`)
    expect(await t.notes(j.card)).toContain('UNFINISHED')

    // `job fetch` says so too, and does not say to push it.
    const fetched = async (bundle: object) => {
      const into = join(t.home, `into-${Object.keys(bundle).length}`)
      await git(t.home, 'clone', '-q', '--no-hardlinks', t.upstream, into)
      const out: string[] = []
      const code = await runJobCli(['fetch', j.id, '--into', into], { home: t.home, port: 1, env: {}, cwd: '/', write: s => { out.push(s) }, owner: async () => 'ours' as const, fetch: async () => Response.json({ job: { ...job, bundle } }) })
      expect(code).toBe(0)
      return out.join('')
    }
    const { unfinished: _u, ...whole } = job.bundle!
    const said = await fetched(job.bundle!)
    expect(said).toContain('2 commits fetched, and the last commit is UNFINISHED')
    expect(said).not.toContain('git push')
    expect(await fetched(whole)).toContain('git push origin')
  })
})
