// The gate every commit of the brain sync goes through: nothing the guard holds gets into a commit, however it got
// into the index. Real repos with a real bare remote. Tokens are made up and built from parts at run time.
import { test, expect, describe, afterAll, setDefaultTimeout } from 'bun:test'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { commitScoped, mergeBeside, readBlobs, untrackedFiles } from '../src/lib/core/git.ts'
import { secretByName } from '../src/brain/secret-files.ts'
import { autosync, autosyncIfDue, currentHeld, watchdogSyncRepo, type SyncRun } from '../src/brain/sync.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

setDefaultTimeout(30_000)

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
async function temp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'syai-gate-'))
  temps.push(d)
  return d
}

const MARK = 'q7R8a1B2c3D4e5F6g7H8'
const token = (n: number | string = 0) => ['gh', 'p_', MARK, String(n).padStart(8, '0')].join('')
const TOKEN = token()

async function git(dir: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-C', dir, ...args])
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
async function put(root: string, rel: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, rel)), { recursive: true })
  await writeFile(join(root, rel), text)
}
const config = async (dir: string) => {
  for (const [k, v] of [['user.email', 'helperbot@example.com'], ['user.name', 'helperbot'], ['commit.gpgsign', 'false']] as const) await git(dir, 'config', k, v)
}

/** A brain with agents helperbot and otherbot, a shared folder and a bare origin. */
async function setup() {
  const root = await temp()
  const origin = join(root, 'origin.git')
  const brain = join(root, 'brain')
  await execCapture(['git', 'init', '--bare', '-b', 'main', origin])
  await execCapture(['git', 'init', '-b', 'main', brain])
  await config(brain)
  await git(brain, 'remote', 'add', 'origin', origin)
  await put(brain, '.gitignore', '.watchdog/\n')
  for (const f of ['agents/helperbot/README.md', 'agents/otherbot/README.md', 'shared/README.md']) await put(brain, f, 'x\n')
  const commitAll = async () => { await git(brain, 'add', '-A'); await git(brain, 'commit', '-qm', 'init'); await git(brain, 'push', '-q', 'origin', 'main') }
  await commitAll()
  const told: string[] = []
  const lines: string[] = []
  const log = async (m: string) => { lines.push(m) }
  const ctxOf = async (name: string): Promise<SyncRun> => {
    const botDir = join(brain, 'agents', name)
    const stateDir = join(botDir, '.watchdog')
    await mkdir(stateDir, { recursive: true })
    return {
      ...makeTestCtx(name, { botDir, stateDir, gitSync: 'on', seeyouraiHome: root }),
      notice: { notify: async m => { told.push(m); return true }, hostName: async () => 'demo-host', identity: (b, h) => `${b}@${h}` },
    }
  }
  const ctx = await ctxOf('helperbot')
  const pushed = async () => (await git(origin, 'ls-tree', '-r', '-z', '--name-only', 'main')).split('\0').filter(Boolean)
  /** Every line any commit on the remote ever added. */
  const everPushed = async (since = '') => git(origin, 'log', '-p', '-m', '--text', '--no-renames', '--format=', `${since}main`)
  return { root, origin, brain, bot: ctx.botDir, ctx, ctxOf, told, lines, log, commitAll, pushed, everPushed, sync: (c = ctx) => autosync(c, log) }
}
type Rig = Awaited<ReturnType<typeof setup>>
const clean = async (t: Rig) => expect(await t.everPushed()).not.toContain(MARK)

/** Run with a `git` first on the PATH: `script` is sh, before the real git (REALGIT) takes over; `verb` is set to git's own command. */
async function withGit(t: Rig, script: string, run: () => Promise<void>): Promise<void> {
  const bin = join(t.root, 'bin')
  const real = Bun.which('git')!
  await put(bin, 'git', `#!/bin/sh\nverb=; skip=\nfor a in "$@"; do\n  if [ -n "$skip" ]; then skip=; continue; fi\n  case "$a" in -C|-c) skip=1;; -*) ;; *) verb=$a; break;; esac\ndone\n${script}\nexec REALGIT "$@"\n`.replaceAll('REALGIT', `'${real}'`))
  await chmod(join(bin, 'git'), 0o755)
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try { await run() } finally { process.env.PATH = path }
}
/** Something happens just before git's own `add` or `commit`. */
const withGitThat = (t: Rig, verb: 'add' | 'commit', before: string, run: () => Promise<void>) =>
  withGit(t, `if [ "$verb" = ${verb} ]; then ( ${before} ) >/dev/null 2>&1; fi`, run)
/** Something happens once, right after git's own `commit`. */
const withGitAfterCommit = (t: Rig, after: string, run: () => Promise<void>) =>
  withGit(t, `if [ "$verb" = commit ] && mkdir '${t.root}/once' 2>/dev/null; then REALGIT "$@"; code=$?; ( unset GIT_INDEX_FILE; ${after} ) >/dev/null 2>&1; exit $code; fi`, run)

describe('a secret does not get past the gate', () => {
  test('held while staged, then moved with its folder', async () => {
    const t = await setup()
    await put(t.bot, 'a/.env', `T=${TOKEN}\n`)
    await put(t.bot, 'a/n.md', TOKEN)
    await git(t.brain, 'add', '-A')
    await t.sync()
    await git(t.brain, 'add', '-A') // the agent stages them again
    await rename(join(t.bot, 'a'), join(t.bot, 'b'))
    await put(t.bot, 'ok.md', 'fine\n')
    await t.sync()
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
    expect(t.told).toHaveLength(2) // the new places are news
    expect(t.told[1]).toContain('agents/helperbot/b/.env (env file)')
  })

  test('a token staged into a tracked note that is then renamed', async () => {
    const t = await setup()
    await put(t.bot, 'note.md', 'one\ntwo\nthree\nfour\n')
    await t.commitAll()
    await put(t.bot, 'note.md', `one\ntwo\nthree\nfour\n${TOKEN}\n`)
    await git(t.brain, 'add', '-A')
    await rename(join(t.bot, 'note.md'), join(t.bot, 'renamed.md'))
    await t.sync()
    await clean(t)
    expect(await t.pushed()).not.toContain('agents/helperbot/renamed.md')
  })

  test('written after the early look, before git add', async () => {
    const t = await setup()
    await put(t.bot, 'ok.md', 'fine\n')
    await withGitThat(t, 'add', `echo ${TOKEN} > '${t.bot}/late.md'`, () => t.sync())
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
    expect(await readFile(join(t.bot, 'late.md'), 'utf8')).toContain(TOKEN)
    expect(t.told.join()).toContain('late.md (GitHub token)')
  })

  for (const others of [false, true]) test(`staged by the agent at the moment of the commit${others ? ', with another agent\'s file staged' : ''}`, async () => {
    const t = await setup()
    await put(t.bot, 'ok.md', 'fine\n')
    if (others) { await put(t.brain, 'agents/otherbot/theirs.md', 'theirs\n'); await git(t.brain, 'add', '-A') }
    await withGitThat(t, 'commit', `echo ${TOKEN} > '${t.bot}/late.md'; REALGIT -C '${t.brain}' add -A`, () => t.sync())
    await t.sync()
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
  })

  test('staged by a git hook: that commit is taken back and the owner is told', async () => {
    const t = await setup()
    await put(t.brain, '.git/hooks/pre-commit', `#!/bin/sh\necho ${TOKEN} > '${t.bot}/hooked.md'\ngit add '${t.bot}/hooked.md'\n`)
    await chmod(join(t.brain, '.git/hooks/pre-commit'), 0o755)
    const head = await git(t.brain, 'rev-parse', 'HEAD')
    await put(t.bot, 'ok.md', 'fine\n')
    // An environment that switches hooks off (GIT_CONFIG_COUNT with core.hooksPath) would skip what is tested.
    const count = process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_CONFIG_COUNT
    try { await t.sync() } finally { if (count !== undefined) process.env.GIT_CONFIG_COUNT = count }
    expect(await git(t.brain, 'rev-parse', 'HEAD')).toBe(head)
    expect(t.told.join()).toContain('hooked.md (GitHub token)')
    await rm(join(t.brain, '.git/hooks/pre-commit'))
    await t.sync()
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
  })

  test('a name that begins with a space, first in git\'s list', async () => {
    const t = await setup()
    const ctx = { ...t.ctx, botDir: t.brain } // the agent's folder is the repo's root
    await put(t.brain, ' note.md', TOKEN)
    expect((await untrackedFiles(t.brain))[0]).toBe(' note.md')
    expect((await currentHeld(ctx)).map(h => h.path)).toEqual([' note.md'])
    await put(t.brain, ' ok.md', 'fine\n')
    await t.sync(ctx)
    await clean(t)
    expect(await t.pushed()).toContain(' ok.md')
    expect(t.told.join()).toContain('( note.md (GitHub token))')
  })

  test('a staged new note git pairs with a deleted one like it', async () => {
    const t = await setup()
    const text = Array.from({ length: 20 }, (_, i) => `line ${i} of a note\n`).join('')
    await put(t.bot, 'old.md', text)
    await t.commitAll()
    await rm(join(t.bot, 'old.md'))
    await put(t.bot, 'new.md', `${text}${TOKEN}\n`)
    await git(t.brain, 'add', '-A')
    expect(await git(t.brain, 'diff', '--cached', '--name-status', '-M')).toStartWith('R')
    await t.sync()
    await clean(t)
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('new.md (GitHub token)')
    expect(t.told[0]).not.toContain('already tracked')
    expect(await t.pushed()).toContain('agents/helperbot/old.md') // its new copy is held
  })

  test('a tracked link replaced by a plain file, by content or by name', async () => {
    const t = await setup()
    for (const [name] of [['link.md', TOKEN], ['.env', 'A=1\n']] as const) await symlink('README.md', join(t.bot, name))
    await t.commitAll()
    for (const [name, text] of [['link.md', TOKEN], ['.env', `A=${TOKEN}\n`]] as const) { await rm(join(t.bot, name)); await writeFile(join(t.bot, name), text) }
    await put(t.bot, 'ok.md', 'fine\n')
    await t.sync()
    await t.sync()
    await clean(t)
    expect(await git(t.origin, 'ls-tree', 'main', '--', 'agents/helperbot/link.md')).toStartWith('120000') // the link stays
    expect((await lstat(join(t.bot, 'link.md'))).isFile()).toBe(true)
    expect(t.told).toHaveLength(1)
    expect((await currentHeld(t.ctx)).map(h => h.path).sort()).toEqual(['agents/helperbot/.env', 'agents/helperbot/link.md'])
  })

  test('at the restart sync, and in the first commit of a repo', async () => {
    const t = await setup()
    await put(t.bot, 'n.md', TOKEN)
    await put(t.bot, 'ok.md', 'fine\n')
    await git(t.brain, 'add', '-A')
    await watchdogSyncRepo(t.ctx, t.log)
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
    await git(t.brain, 'update-ref', '-d', 'HEAD')
    await git(t.brain, 'add', '-A')
    expect(await commitScoped(t.bot, 'first', ['.'], async cs => new Set(cs.map(c => c.path).filter(p => p.endsWith('n.md'))))).toBe(true)
    expect(await git(t.brain, 'show', '--name-only', '--format=', 'HEAD')).toBe('agents/helperbot/README.md\nagents/helperbot/ok.md')
  })

  test('in the middle of a merge the index is left alone', async () => {
    const t = await setup()
    await git(t.brain, 'checkout', '-qb', 'side')
    await put(t.brain, 'shared/side.md', 'side\n')
    await git(t.brain, 'add', '-A'); await git(t.brain, 'commit', '-qm', 'side')
    await git(t.brain, 'checkout', '-q', 'main')
    await put(t.brain, 'shared/main.md', 'main\n')
    await t.commitAll()
    await git(t.brain, 'merge', '-q', '--no-commit', '--no-ff', 'side')
    await put(t.bot, 'n.md', TOKEN)
    await put(t.bot, 'ok.md', 'fine\n')
    await t.sync()
    expect(await git(t.brain, 'diff', '--cached', '--name-only')).toBe('shared/side.md')
    await git(t.brain, 'commit', '-qm', 'merged')
    await t.sync()
    await clean(t)
    expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'shared/side.md']))
  })

  test('nothing is committed when git cannot show what is in the index', async () => {
    const t = await setup()
    await put(t.bot, 'n.md', TOKEN)
    await put(t.bot, 'ok.md', 'fine\n')
    const head = await git(t.brain, 'rev-parse', 'HEAD')
    await withGit(t, '[ "$verb" = cat-file ] && exit 1', () => t.sync())
    expect(await git(t.brain, 'rev-parse', 'HEAD')).toBe(head)
    expect(t.lines.join()).toContain('could not check what would be committed')
  })
})

describe('ordinary work is not in its way', () => {
  test('a note that holds an old token moves, however it is staged', async () => {
    const t = await setup()
    await put(t.bot, 'a.md', `${TOKEN}\n`)
    await put(t.bot, 'b.md', `${token(1)}\n`)
    await t.commitAll()
    await rename(join(t.bot, 'a.md'), join(t.bot, 'a2.md'))
    await git(t.bot, 'mv', 'b.md', 'b2.md')
    await t.sync()
    expect((await t.pushed()).filter(f => /[ab]2?\.md$/.test(f))).toEqual(['agents/helperbot/a2.md', 'agents/helperbot/b2.md'])
    expect(t.told).toEqual([])
  })

  test('a copy of a tracked env file is a new one', async () => {
    const t = await setup()
    await put(t.bot, 'blank.env', 'KEY=\n')
    await t.commitAll()
    await put(t.bot, '.env', 'KEY=\n')
    await git(t.brain, 'add', '-A')
    await t.sync()
    expect(await t.pushed()).not.toContain('agents/helperbot/.env')
  })

  test('a kept deletion makes way for a note that needs its place', async () => {
    const t = await setup()
    await put(t.bot, 'plan', 'the plan\n')
    await t.commitAll()
    await rm(join(t.bot, 'plan'))
    await put(t.bot, 'plan/one.md', 'part one\n')
    await put(t.bot, 'old/plan', TOKEN)
    await t.sync()
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/plan/one.md')
    expect(await git(t.brain, 'status', '--porcelain')).toBe('?? agents/helperbot/old/')
  })

  test('another agent\'s staged files stay staged, a held one of ours beside them', async () => {
    const t = await setup()
    await put(t.brain, 'agents/otherbot/theirs.md', 'theirs\n')
    await rm(join(t.brain, 'agents/otherbot/README.md'))
    await put(t.bot, 'n.md', TOKEN)
    await put(t.bot, 'ok.md', 'fine\n')
    await git(t.brain, 'add', '-A')
    await t.sync()
    await clean(t)
    expect(await git(t.brain, 'show', '--name-only', '--format=', 'HEAD')).toBe('agents/helperbot/ok.md')
    expect(await git(t.brain, 'diff', '--cached', '--name-status')).toBe('D\tagents/otherbot/README.md\nA\tagents/otherbot/theirs.md')
    expect((await readdir(join(t.brain, '.git'))).filter(f => f.startsWith('index'))).toEqual(['index'])
  })

  test('blobs are read as bytes, one too big is not read', async () => {
    const t = await setup()
    const bytes = Buffer.from([0x20, 0xff, 0x00, 0x0a, 0xc3, 0xa9, 0x0a])
    await writeFile(join(t.bot, 'b.bin'), bytes)
    await put(t.bot, 'big.md', 'x'.repeat(100))
    await put(t.bot, 'empty.md', '')
    const ids = await Promise.all(['b.bin', 'big.md', 'empty.md'].map(f => git(t.bot, 'hash-object', '-w', f)))
    const got = new Map<string, string | null>()
    await readBlobs(t.bot, [...ids, ids[0]!], 50, (id, text) => got.set(id, text))
    expect(ids.map(id => got.get(id))).toEqual([bytes.toString('latin1'), null, ''])
    expect(readBlobs(t.bot, ['1'.repeat(40)], 50, () => {})).rejects.toThrow('could not read')
  })

  test('1,000 changed files take as many git calls as one', async () => {
    const calls: number[] = []
    for (const n of [1, 1000]) {
      const t = await setup()
      for (let i = 0; i < n; i++) await put(t.bot, `notes/${i}.md`, `note ${i}\n`)
      const trace = join(t.root, 'trace')
      process.env.GIT_TRACE2_EVENT = trace
      try { await t.sync() } finally { delete process.env.GIT_TRACE2_EVENT }
      expect((await t.pushed()).filter(f => f.includes('/notes/'))).toHaveLength(n)
      const starts = (await readFile(trace, 'utf8')).split('\n').filter(l => l.includes('"event":"start"')).map(l => JSON.parse(l) as { sid: string })
      calls.push(starts.filter(s => !s.sid.includes('/')).length) // ours, not the ones git starts itself
    }
    expect(calls[1]).toBe(calls[0]!)
  })
})

// Whatever is held, the rest of the sync does its work, and nothing on disk is lost.
const HOUR = 3600_000
for (const [how, save] of [
  ['tick', autosync],
  ['restart', watchdogSyncRepo],
] as const) describe(`holding a file costs nothing else: ${how}`, () => {
  /** Another computer pushes a note, so the sync has to rebase. */
  async function farPush(t: Rig, name = 'far'): Promise<void> {
    const far = join(t.root, name)
    await execCapture(['git', 'clone', '-q', t.origin, far])
    await config(far)
    await put(far, `shared/${name}.md`, 'far\n')
    await git(far, 'add', '-A'); await git(far, 'commit', '-qm', 'far'); await git(far, 'push', '-q', 'origin', 'main')
  }
  const mergeBesideRemote = async (t: Rig) => { await git(t.brain, 'fetch', '-q', 'origin', 'main'); return mergeBeside(t.brain, 'FETCH_HEAD', 'merge') }
  const text = (t: Rig, rel: string) => readFile(join(t.brain, rel), 'utf8')
  const marker = (c: SyncRun, name: string) => Bun.file(join(c.stateDir, name)).exists()

  for (const [name, was, now] of [['a tracked folder', 'keys/a.md', 'keys'], ['a tracked file', 'plan', 'plan/plan']] as const) {
    test(`a held file in the place of ${name}`, async () => {
      const t = await setup()
      await put(t.bot, was, 'one\n')
      await t.commitAll()
      await farPush(t)
      await rm(join(t.bot, was.split('/')[0]!), { recursive: true })
      await put(t.bot, now, TOKEN)
      await put(t.bot, 'ok.md', 'fine\n')
      await save(t.ctx, t.log)
      await clean(t)
      expect(await readFile(join(t.bot, now), 'utf8')).toBe(TOKEN)
      const files = await t.pushed()
      expect(files).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'shared/far.md']))
      expect(files).not.toContain(`agents/helperbot/${was}`)
      expect(await git(t.brain, 'stash', 'list')).toBe('')
    })
  }

  for (const [name, was, now] of [['folder to file', 'keys/a.md', 'keys'], ['file to folder', 'plan', 'plan/one.md']] as const) {
    for (const onlyStaged of [false, true]) for (const oldGit of [false, true]) test(`another agent's unsaved ${name}${onlyStaged ? ' (the old one only staged)' : ''} ${oldGit ? 'waits with a git that has no merge-tree' : 'does not stop the push'}`, async () => {
      const t = await setup()
      const theirs = 'agents/otherbot'
      await put(t.brain, `${theirs}/note.md`, 'one\n')
      if (!onlyStaged) await put(t.brain, `${theirs}/${was}`, 'one\n')
      await t.commitAll()
      await farPush(t)
      if (onlyStaged) { await put(t.brain, `${theirs}/${was}`, 'one\n'); await git(t.brain, 'add', '-A') }
      await rm(join(t.brain, theirs, was.split('/')[0]!), { recursive: true })
      await put(t.brain, `${theirs}/${now}`, 'only here\n')
      await put(t.brain, `${theirs}/note.md`, 'edited\n')
      let clock = Date.now()
      const next = async () => { await put(t.bot, 'ok.md', `${clock}\n`); await withGit(t, oldGit ? '[ "$verb" = merge-tree ] && exit 129' : '', () => save(t.ctx, t.log, () => clock)) }
      const intact = async () => expect([await text(t, `${theirs}/${now}`), await text(t, `${theirs}/note.md`)]).toEqual(['only here\n', 'edited\n'])
      await next()
      await intact()
      if (!oldGit) {
        expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'shared/far.md']))
        expect(t.told).toEqual([])
        return
      }
      expect(t.lines.join()).toContain('no rebase onto origin/main')
      expect(await marker(t.ctx, 'PUSH_FAILED')).toBe(true)
      expect(t.told).toEqual([]) // it may be saved any minute
      for (let i = 0; i < 2; i++) { clock += HOUR; await next() }
      await intact()
      expect(t.told).toHaveLength(1)
      expect(t.told[0]).toContain(`${theirs}/${now}`)
      // Its own sync saves it, and all is well.
      await autosync(await t.ctxOf('otherbot'), t.log)
      await next()
      await intact()
      expect(await t.pushed()).toEqual(expect.arrayContaining([`${theirs}/${now}`, 'agents/helperbot/ok.md', 'shared/far.md']))
      expect(await marker(t.ctx, 'PUSH_FAILED')).toBe(false)
    })
  }

  test('an ignored file is not written over by one the remote has', async () => {
    const t = await setup()
    await put(t.brain, '.gitignore', '.watchdog/\nshared/far.md\n')
    await t.commitAll()
    await put(t.brain, 'shared/far.md', 'only here\n')
    const far = join(t.root, 'far')
    await execCapture(['git', 'clone', '-q', t.origin, far])
    await config(far)
    await put(far, 'shared/far.md', 'far\n')
    await git(far, 'add', '-f', '-A', '.'); await git(far, 'commit', '-qm', 'far'); await git(far, 'push', '-q', 'origin', 'main')
    for (const hours of [0, 1, 2]) {
      await put(t.bot, 'ok.md', `${hours}\n`)
      await save(t.ctx, t.log, () => Date.now() + hours * HOUR)
    }
    expect(await text(t, 'shared/far.md')).toBe('only here\n')
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('shared/far.md')
  })

  test('the agent\'s own commit is pushed while a file is held', async () => {
    const t = await setup()
    await put(t.bot, '.env', TOKEN)
    await save(t.ctx, t.log)
    await put(t.bot, 'own.md', 'mine\n')
    await git(t.bot, 'add', 'own.md'); await git(t.brain, 'commit', '-qm', 'own')
    await save(t.ctx, t.log)
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/own.md')
    expect(t.told).toHaveLength(1)
  })

  test('a gate that cannot decide is told once a streak', async () => {
    const t = await setup()
    await put(t.bot, 'ok.md', 'fine\n')
    let clock = Date.now()
    const broken = (later: number) => { clock += later; return withGit(t, '[ "$verb" = cat-file ] && exit 1', () => save(t.ctx, t.log, () => clock)) }
    await broken(0)
    expect(t.told).toHaveLength(0) // not for a moment's trouble
    await broken(HOUR)
    await broken(60_000)
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('NOT being saved')
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(true)
    await save(t.ctx, t.log, () => clock)
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(false)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
    await put(t.bot, 'ok.md', 'again\n')
    await broken(0)
    await broken(HOUR)
    expect(t.told).toHaveLength(2)
  })

  test('changes git cannot stage are told once they have lasted', async () => {
    const t = await setup()
    await put(t.bot, 'ok.md', 'fine\n')
    await put(t.brain, '.git/index.lock', '')
    let clock = Date.now()
    await save(t.ctx, t.log, () => clock)
    expect([t.told.length, await marker(t.ctx, 'SAVE_FAILED')]).toEqual([0, true])
    clock += HOUR
    await save(t.ctx, t.log, () => clock)
    expect(t.told).toHaveLength(1)
    await rm(join(t.brain, '.git/index.lock'))
    await save(t.ctx, t.log, () => clock)
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(false)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
  })

  /** As when the computer goes off in the middle of the sync's rebase: git stops there, and nobody takes it back. */
  const cutShort = (t: Rig) => withGit(t, '[ "$verb" = rebase ] && { case "$*" in *--abort*) exit 1;; esac; REALGIT "$@" --exec false; exit 1; }', () => save(t.ctx, t.log))

  test('a rebase of its own that was cut short is taken back by the next sync', async () => {
    const t = await setup()
    await farPush(t)
    await put(t.bot, 'ok.md', 'fine\n')
    await cutShort(t)
    expect(await Bun.file(join(t.brain, '.git/seeyourai-rebase')).exists()).toBe(true)
    await put(t.bot, 'later.md', 'more\n')
    await save(t.ctx, t.log)
    expect(t.lines.join()).toContain('took back a rebase of ours')
    expect(await Bun.file(join(t.brain, '.git/seeyourai-rebase')).exists()).toBe(false)
    expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'agents/helperbot/later.md', 'shared/far.md']))
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(false)
  })

  for (const how of ['edited a note', 'committed'] as const) test(`one cut short in which an agent ${how} since is left alone, and told`, async () => {
    const t = await setup()
    await put(t.bot, 'note.md', 'before\n')
    await t.commitAll()
    await farPush(t)
    await put(t.bot, 'ok.md', 'fine\n')
    await cutShort(t)
    await put(t.bot, 'note.md', 'since\n')
    const keep = () => git(t.brain, 'commit', '-qam', 'since')
    if (how === 'committed') await keep()
    for (const hours of [0, 2, 3]) await save(t.ctx, t.log, () => Date.now() + hours * HOUR)
    expect(await text(t, 'agents/helperbot/note.md')).toBe('since\n')
    const told = t.told.filter(m => m.includes('NOT being saved'))
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('git rebase --continue')
    expect(told[0]).toContain('commit your changes first')
    if (how === 'edited a note') await keep()
    await git(t.brain, '-c', 'core.editor=true', 'rebase', '--continue')
    await save(t.ctx, t.log)
    expect(await git(t.origin, 'show', 'main:agents/helperbot/note.md')).toBe('since')
  })

  test('somebody else\'s rebase is never taken for ours, whatever ours left behind', async () => {
    const t = await setup()
    await put(t.brain, 'shared/n.md', 'one\n')
    await t.commitAll()
    await farPush(t)
    await put(t.bot, 'ok.md', 'fine\n')
    await cutShort(t)
    await git(t.brain, 'rebase', '--abort') // a person clears it up; the file that named it stays
    await git(t.brain, 'checkout', '-qb', 'side'); await put(t.brain, 'shared/n.md', 'side\n'); await git(t.brain, 'commit', '-qam', 'side')
    await git(t.brain, 'checkout', '-q', 'main'); await put(t.brain, 'shared/n.md', 'main\n'); await git(t.brain, 'commit', '-qam', 'main')
    expect((await execCapture(['git', '-C', t.brain, 'rebase', 'side'])).code).not.toBe(0)
    await put(t.brain, 'shared/n.md', 'half merged by hand\n')
    await save(t.ctx, t.log)
    expect(await text(t, 'shared/n.md')).toBe('half merged by hand\n')
  })

  test('somebody else\'s rebase that stopped with nothing unsaved in it is not ours either', async () => {
    const t = await setup()
    await farPush(t)
    await put(t.bot, 'ok.md', 'fine\n')
    await cutShort(t)
    await git(t.brain, 'rebase', '--abort') // a person clears it up; the file that named it stays
    await git(t.brain, 'checkout', '-qb', 'side'); await put(t.brain, 'shared/side.md', 'side\n'); await git(t.brain, 'add', '-A'); await git(t.brain, 'commit', '-qm', 'side')
    await git(t.brain, 'checkout', '-q', 'main'); await put(t.brain, 'shared/main.md', 'main\n'); await git(t.brain, 'add', '-A'); await git(t.brain, 'commit', '-qm', 'main')
    expect((await execCapture(['git', '-C', t.brain, 'rebase', '--exec', 'false', 'side'])).code).not.toBe(0)
    expect(await git(t.brain, 'status', '--porcelain')).toBe('')
    const at = await git(t.brain, 'rev-parse', 'HEAD')
    await save(t.ctx, t.log)
    expect(await git(t.brain, 'rev-parse', 'HEAD')).toBe(at)
    expect((await lstat(join(t.brain, '.git/rebase-merge'))).isDirectory()).toBe(true)
  })

  test('a link nobody saved, in the place of a folder the remote changed, stays', async () => {
    const t = await setup()
    await put(t.brain, 'shared/old/a.md', 'one\n')
    await t.commitAll()
    await farPush(t, 'old/a')
    await mkdir(join(t.root, 'moved'))
    await rm(join(t.brain, 'shared/old'), { recursive: true })
    await symlink(join(t.root, 'moved'), join(t.brain, 'shared/old'))
    await put(t.bot, 'ok.md', 'fine\n')
    expect(await mergeBesideRemote(t)).toBe('refused')
    await save(t.ctx, t.log)
    expect((await lstat(join(t.brain, 'shared/old'))).isSymbolicLink()).toBe(true)
  })

  test('an agent commits while the remote is merged: nothing of the remote is undone', async () => {
    const t = await setup()
    await put(t.bot, 'own.md', 'one\n')
    await t.commitAll()
    await farPush(t)
    await put(t.bot, 'own.md', 'two\n')
    await withGit(t, `[ "$verb" = update-ref ] && ( unset GIT_INDEX_FILE; REALGIT -C '${t.brain}' commit -qam theirs ) >/dev/null 2>&1`, async () => { expect(await mergeBesideRemote(t)).toBe('refused') })
    await save(t.ctx, t.log)
    expect(await text(t, 'shared/far.md')).toBe('far\n')
    expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/own.md', 'shared/far.md']))
  })

  test('a folder .gitignore leaves out is no trouble', async () => {
    const t = await setup()
    await put(t.brain, '.gitignore', '.watchdog/\nshared/\n')
    await t.commitAll()
    await put(t.brain, 'shared/new.md', 'left out\n')
    await put(t.bot, 'ok.md', 'fine\n')
    await save(t.ctx, t.log)
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(false)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
  })

  test('an unfinished rebase is left as it is, and told once it has lasted', async () => {
    const t = await setup()
    await put(t.brain, 'shared/n.md', 'one\n')
    await t.commitAll()
    await git(t.brain, 'checkout', '-qb', 'side')
    await put(t.brain, 'shared/n.md', 'side\n')
    await git(t.brain, 'commit', '-qam', 'side')
    await git(t.brain, 'checkout', '-q', 'main')
    await put(t.brain, 'shared/n.md', 'main\n')
    await git(t.brain, 'commit', '-qam', 'main')
    expect((await execCapture(['git', '-C', t.brain, 'rebase', 'side'])).code).not.toBe(0)
    await put(t.brain, 'shared/n.md', 'half merged by hand\n')
    await save(t.ctx, t.log)
    expect(t.told).toEqual([])
    for (let i = 0; i < 2; i++) await save(t.ctx, t.log, () => Date.now() + 2 * HOUR)
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('is not finished')
    expect(await text(t, 'shared/n.md')).toBe('half merged by hand\n')
    await git(t.brain, 'add', '-A')
    await git(t.brain, '-c', 'core.editor=true', 'rebase', '--continue')
    await save(t.ctx, t.log)
    expect(await marker(t.ctx, 'SAVE_FAILED')).toBe(false)
    expect(await git(t.origin, 'show', 'main:shared/n.md')).toBe('half merged by hand')
  })

  test('an agent\'s commit that lands right after ours stays', async () => {
    const t = await setup()
    await put(t.brain, 'agents/otherbot/theirs.md', 'theirs\n')
    await git(t.brain, 'add', '-A')
    await put(t.bot, 'ok.md', 'fine\n')
    await withGitAfterCommit(t, `REALGIT -C '${t.brain}' commit -qm 'by the agent'`, () => save(t.ctx, t.log))
    expect(await git(t.brain, 'log', '-1', '--format=%s')).toBe('by the agent')
    expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'agents/otherbot/theirs.md']))
  })

  test('a secret in a commit with another on top is not pushed by anyone, and told', async () => {
    const t = await setup()
    await put(t.bot, 'ok.md', 'fine\n')
    const slip = `if [ "$verb" = commit ] && [ ! -d '${t.root}/once' ]; then echo ${TOKEN} > '${t.bot}/late.md'; REALGIT -C '${t.brain}' add -A; fi`
    await withGit(t, `${slip}\nif [ "$verb" = commit ] && mkdir '${t.root}/once' 2>/dev/null; then REALGIT "$@"; REALGIT -C '${t.brain}' commit -q --allow-empty -m 'by the agent' >/dev/null; exit 0; fi`, () => save(t.ctx, t.log))
    // `once` stops the slip for the second commit only; the first one holds the secret.
    expect(await git(t.brain, 'log', '-1', '--format=%s')).toBe('by the agent')
    expect(await git(t.brain, 'show', 'HEAD:agents/helperbot/late.md')).toBe(TOKEN)
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('agents/helperbot/late.md')
    expect(t.told[0]).not.toContain(MARK)
    const other = await t.ctxOf('otherbot')
    // Not later, not from another agent, and not after the commit was rewritten with the secret in it.
    await git(t.brain, 'commit', '-q', '--amend', '--allow-empty', '-m', 'reworded')
    await git(t.brain, 'reset', '-q', '--soft', 'HEAD~2')
    await git(t.brain, 'commit', '-qm', 'both')
    await farPush(t)
    for (const c of [t.ctx, other]) { await put(c.botDir, 'more.md', 'more\n'); await save(c, t.log) }
    await clean(t)
    expect(await marker(t.ctx, 'PUSH_FAILED')).toBe(true)
    // Out of the history: the next sync pushes.
    await git(t.brain, 'reset', '-q', 'origin/main')
    for (const c of [t.ctx, other]) { await put(c.botDir, 'more.md', 'done\n'); await save(c, t.log) }
    await clean(t)
    expect(await t.pushed()).toEqual(expect.arrayContaining(['agents/helperbot/ok.md', 'agents/helperbot/more.md', 'agents/otherbot/more.md']))
    expect(await marker(t.ctx, 'PUSH_FAILED')).toBe(false)
  })

  test('a git without --no-relative, and a config that asks for relative paths', async () => {
    const t = await setup()
    await git(t.brain, 'config', 'diff.relative', 'true')
    await put(t.bot, 'ok.md', 'fine\n')
    await put(t.bot, 'n.md', TOKEN)
    await withGit(t, 'for a in "$@"; do [ "$a" = --no-relative ] && exit 129; done', () => save(t.ctx, t.log))
    await clean(t)
    expect(await t.pushed()).toContain('agents/helperbot/ok.md')
  })
})

test('a sync that saved nothing does not count as a good one: the next tick tries again', async () => {
  const t = await setup()
  const lastOk = () => Bun.file(join(t.ctx.stateDir, 'last-sync-ok')).text().catch(() => null)
  await put(t.bot, 'ok.md', 'fine\n')
  await withGit(t, '[ "$verb" = cat-file ] && exit 1', () => autosyncIfDue(t.ctx, t.log))
  expect(await lastOk()).toBeNull()
  await autosyncIfDue(t.ctx, t.log, () => Date.now() + 60_000)
  expect(await lastOk()).not.toBeNull()
  expect(await t.pushed()).toContain('agents/helperbot/ok.md')
})

for (const [name, stuck] of [['nobody takes it up', false], ['the agent began to settle it and stopped', true]] as const) {
  test(`a conflict with the remote reaches the Steward, and the owner a day later: ${name}`, async () => {
    const t = await setup()
    const steward: string[] = []
    t.ctx.notice.tellSteward = async c => { steward.push(c.title); return true }
    await put(t.brain, 'shared/n.md', 'one\n')
    await t.commitAll()
    const far = join(t.root, 'far')
    await execCapture(['git', 'clone', '-q', t.origin, far])
    await config(far)
    await put(far, 'shared/n.md', 'far\n')
    await git(far, 'commit', '-qam', 'far'); await git(far, 'push', '-q', 'origin', 'main')
    await put(t.brain, 'shared/n.md', 'near\n')
    const T0 = 1_800_000_000_000
    if (stuck) await put(t.ctx.stateDir, 'RECONCILE_INPROGRESS', '')
    for (const hours of [0, 1, 20, 26, 50]) await autosyncIfDue(t.ctx, t.log, () => T0 + hours * 3600_000)
    expect([steward.length, t.told.length]).toEqual([1, 1])
  }, 30_000)
}

// A few hundred random steps by two agents and another computer. After every sync: no secret in any commit on the
// remote, every ordinary note of the agent that synced (and the shared ones) there as it is on disk, and every
// file still on disk.
describe.concurrent('random work', () => {
  // BRAIN_SEEDS=1,2,3 BRAIN_STEPS=300 for a longer look. A busy computer starts git slowly, so the time is wide.
  const STEPS = Number(process.env.BRAIN_STEPS ?? 60)
  for (const seed of (process.env.BRAIN_SEEDS ?? '11,42,2026').split(',').map(Number)) test(`seed ${seed}`, async () => {
    let state = seed
    const next = (n: number) => (state = (state * 48271) % 2147483647) % n
    const pick = <T,>(xs: readonly T[]): T => xs[next(xs.length)]!
    const t = await setup()
    const far = join(t.root, 'far')
    await execCapture(['git', 'clone', '-q', t.origin, far])
    await config(far)
    const agents = [t.ctx, await t.ctxOf('otherbot')]
    const places = ['agents/helperbot', 'agents/helperbot/memory', 'agents/otherbot', 'agents/otherbot/a b', 'shared', 'shared/deep/er']
    const odd = ['n', ' lead', 'trail ', 'two\nlines', 'quo"te', "it's", 'café', '-dash', ':(top)x', 'star*', 'back\\slash', '#hash']
    let serial = 0
    const newName = (ext = '.md') => `${pick(places)}/${pick(odd)}${++serial}${ext}`
    const secretName = () => `${pick(places)}/d${++serial}/${pick(['.env', '.env.local', 'id_rsa', 'x.pem'])}`

    const inHead = async () => new Set((await git(t.brain, 'ls-tree', '-r', '-z', '--name-only', 'HEAD')).split('\0'))
    const filesIn = async (dir: string): Promise<string[]> => {
      const out: string[] = []
      for (const e of await readdir(join(t.brain, dir), { withFileTypes: true })) {
        if (e.name === '.watchdog') continue
        if (e.isDirectory()) out.push(...await filesIn(`${dir}/${e.name}`))
        else out.push(`${dir}/${e.name}`)
      }
      return out
    }
    const mine = async () => (await filesIn('.')).map(f => f.slice(2)).filter(f => /^(agents|shared)\//.test(f) && !/(^|\/)(README|tick)\.md$/.test(f))
    const isLink = async (f: string) => (await lstat(join(t.brain, f))).isSymbolicLink()
    const secretText = () => pick([token(++serial), `text\n${token(++serial)}\nmore\n`, `# note\n${'same line\n'.repeat(12)}${token(++serial)}\n`])
    const noteText = () => pick([`note ${++serial}\n`, `# note\n${'same line\n'.repeat(12)}${++serial}\n`, `note ${serial}\n`])

    const steps: (() => Promise<unknown>)[] = [
      () => put(t.brain, newName(), noteText()),
      () => put(t.brain, newName(), noteText()),
      () => put(t.brain, newName(), secretText()),
      () => put(t.brain, secretName(), `V=${token(++serial)}\n`),
      () => symlink('README.md', join(t.brain, 'shared', `link${++serial}`)),
      () => git(t.brain, 'add', '-A'),
      async () => { // edit a note; a token goes only where HEAD has no file yet (an edit to a tracked file is let through)
        const f = pick(await mine())
        if (!f) return
        const tracked = (await inHead()).has(f)
        if (await isLink(f)) { await rm(join(t.brain, f)); await put(t.brain, f, secretText()); return }
        const text = await readFile(join(t.brain, f), 'utf8')
        if (tracked && text.includes(MARK)) return
        await put(t.brain, f, `${text}${tracked || next(2) ? noteText() : secretText()}`)
      },
      async () => { const f = pick(await mine()); if (f) await rm(join(t.brain, f)) },
      async () => { // move, sometimes staged, sometimes with a token added on the way
        const f = pick(await mine())
        if (!f) return
        const to = `${pick(places)}/m${++serial}/${secretByName(f) || next(2) ? f.split('/').pop()! : `${pick(odd)}${serial}.md`}`
        if (next(2)) await git(t.brain, 'add', '-A')
        await mkdir(dirname(join(t.brain, to)), { recursive: true })
        await rename(join(t.brain, f), join(t.brain, to))
        if (next(3) === 0 && !(await isLink(to))) await writeFile(join(t.brain, to), `${await readFile(join(t.brain, to), 'utf8')}${secretText()}`)
        if (next(2)) await git(t.brain, 'add', '-A')
      },
      async () => { // a folder becomes a file, sometimes with a token
        const f = pick((await mine()).filter(x => /\/[dm]\d+\/[^/]*$/.test(x)))
        if (!f) return
        await rm(dirname(join(t.brain, f)), { recursive: true })
        await writeFile(dirname(join(t.brain, f)), next(2) ? noteText() : secretText())
      },
      async () => { // a file becomes a folder, sometimes with a token in it
        const f = pick(await mine())
        if (!f) return
        await rm(join(t.brain, f))
        await put(t.brain, `${f}/${pick([f.split('/').pop()!, `${pick(odd)}${++serial}`])}`, next(2) ? noteText() : secretText())
      },
      async () => { // the other computer pushes
        await git(far, 'pull', '-q', '--rebase', 'origin', 'main')
        await put(far, `shared/far/${++serial}.md`, noteText())
        await git(far, 'add', '-A'); await git(far, 'commit', '-qm', 'far'); await git(far, 'push', '-q', 'origin', 'main')
      },
      async () => { // the agent merges it by hand; a sync comes in the middle
        await git(t.brain, 'fetch', '-q', 'origin')
        await git(t.brain, 'reset', '-q')
        const m = await execCapture(['git', '-C', t.brain, 'merge', '-q', '--no-ff', '--no-commit', 'FETCH_HEAD'])
        if ((await execCapture(['git', '-C', t.brain, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code !== 0) return
        expect([m.code, m.stderr]).toEqual([0, ''])
        await t.sync(pick(agents))
        await git(t.brain, 'commit', '-qm', 'merge')
      },
    ]

    let checked = ''
    let notes = 0
    let secrets = 0
    let synced = 0
    let waited = 0
    for (let i = 0; i < STEPS; i++) {
      await pick(steps)()
      if (next(8) !== 0 && i < STEPS - 1) continue
      const who = pick(agents)
      await put(who.botDir, 'tick.md', `${i}\n`) // so there is always something to push
      const onDisk = async () => new Map(await Promise.all((await mine()).map(async f => [f, (await isLink(f)) ? 'link' : await readFile(join(t.brain, f), 'latin1')] as const)))
      const before = await onDisk()
      const said = t.lines.length
      await (next(4) === 0 ? watchdogSyncRepo(who, t.log) : t.sync(who))
      expect(await t.everPushed(checked)).not.toContain(MARK)
      checked = `${await git(t.origin, 'rev-parse', 'main')}..`

      const remote = new Map((await git(t.origin, 'ls-tree', '-r', '-z', 'main')).split('\0').filter(Boolean).map(l => [l.slice(l.indexOf('\t') + 1), l.split(/[ \t]/)[2]!]))
      const at = `agents/${who.botName}/`
      const now = await onDisk()
      expect([i, [...before].filter(([f, text]) => now.get(f) !== text).map(([f]) => f)]).toEqual([i, []])
      // The other agent's swap is not saved yet: this sync waits for it.
      if (t.lines.slice(said).some(l => l.startsWith('no rebase onto'))) { waited++; continue }
      synced++
      for (const f of now.keys()) {
        if (!f.startsWith(at) && !f.startsWith('shared/')) continue
        if (await isLink(f)) continue
        const text = await readFile(join(t.brain, f))
        if (text.includes(MARK)) { secrets++; continue }
        if (secretByName(f)) continue
        notes++
        const id = new Bun.CryptoHasher('sha1').update(`blob ${text.length}\0`).update(text).digest('hex')
        expect([i, f, remote.get(f)]).toEqual([i, f, id])
      }
    }
    expect(notes).toBeGreaterThan(STEPS / 4)
    expect(secrets).toBeGreaterThan(5)
    expect(synced).toBeGreaterThan(waited)
    if (process.env.BRAIN_STEPS) console.log(`seed ${seed}: ${synced} syncs, ${waited} waited, ${notes} notes and ${secrets} secrets looked at`)
    expect(t.lines.filter(l => /could not|CONFLICT|FAILED/.test(l))).toEqual([])
  }, 120_000)
})
