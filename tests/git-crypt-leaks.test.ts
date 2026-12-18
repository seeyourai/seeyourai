// The ways a file kept encrypted with git-crypt could still leave this computer in a job, closed one by one: the newest
// state note, board cards, a skill's own .git, a repository git cannot read, git answering short, paths spelled another way,
// the owner's own attributes file, and a `package: always` note nothing links. Plus the brain-check and package-check edges.
// git-crypt itself is not needed: a .gitattributes marks the files, the way git-crypt's does. Everything is invented
// (helperbot, demo notes), in temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgentPackage, JOB_TOOL_NAMES, PackageError, packageView, type BuiltPackage } from '../src/lib/jobs/agent-package.ts'
import { encryptedPaths, plainCryptBlobs } from '../src/lib/jobs/git-crypt.ts'
import { stateFor } from '../src/commands/recent-messages.ts'
import { checkAgentPackage } from '../src/commands/package-check.ts'
import { changeBoard, loadBoard, tasksDir } from '../src/lib/bot/board.ts'
import { noteBot, setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { relatedCardsOf } from '../src/lib/jobs/package-cards.ts'
import { PACKAGE_LIMITS } from '../src/lib/jobs/agent-package.ts'
import { namedCards } from '../src/lib/jobs/agent-package.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { authDir } from '../src/lib/access/auth-store.ts'
import { portableChecks } from '../src/lib/bot/portable-checks.ts'
import { packageFingerprint } from '../src/lib/bot/package-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const NOW = 1_800_000_000_000
const ENC = "encrypted in this agent's git (git-crypt)"
const note = (name: string, extra: string, body: string) => `---\nname: ${name}\ndescription: about ${name}\n${extra}---\n${body}\n`

const git = (cwd: string, ...a: string[]) => {
  const r = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
  return r.stdout.toString().trim()
}

async function temp(name: string): Promise<string> {
  const d = await realpath(await mkdtemp(join(tmpdir(), `syai-leak-${name}-`)))
  temps.push(d)
  return d
}

/** A brain repository with helperbot in it; `attrs` is its .gitattributes. */
async function makeBrain(attrs: string): Promise<{ brain: string; dir: string }> {
  const brain = await temp('brain')
  git(brain, 'init', '-q')
  await writeFile(join(brain, '.gitattributes'), attrs)
  const dir = join(brain, 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await mkdir(join(dir, '.claude', 'skills'), { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\nI help with the demo garden.\n')
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [plan](tomato-plan.md)\n')
  await writeFile(join(dir, 'memory', 'tomato-plan.md'), note('tomato plan', '', 'PLAIN-NOTE-TEXT'))
  return { brain, dir }
}

const textOf = (b: BuiltPackage) => packageView(b, { content: true }).files.map(f => `${f.path}\n${'content' in f ? f.content : ''}`).join('\n')
const build = (dir: string, o: Partial<Parameters<typeof buildAgentPackage>[3]> = {}, card?: Parameters<typeof buildAgentPackage>[1], memory: string[] = []) =>
  buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, card, memory, { jobId: 'j-leak', now: NOW, tools: JOB_TOOL_NAMES, skipDirs: [], agentDirs: [dir], ...o })

/** Run `fn` with these environment variables set, then put them back. */
async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]))
  Object.assign(process.env, vars)
  try { return await fn() } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}

describe('1. the newest state note', () => {
  test('an encrypted newest note is left out and named, with no going back to an older one; package-check says so', async () => {
    const { dir } = await makeBrain('helperbot/memory/state-new.md filter=git-crypt diff=git-crypt\n')
    await writeFile(join(dir, 'memory', 'state-old.md'), 'OLD-STATE-TEXT\n')
    await writeFile(join(dir, 'memory', 'state-new.md'), 'VAULT-STATE-TEXT\n')
    await utimes(join(dir, 'memory', 'state-old.md'), new Date(NOW - 60_000), new Date(NOW - 60_000))
    await utimes(join(dir, 'memory', 'state-new.md'), new Date(NOW), new Date(NOW))
    const st = await stateFor(dir)
    expect(st.text).toBeNull()
    expect(st.leftOut).toEqual(['the newest state note (memory/state-new.md)'])
    expect(st.line).toContain(ENC)
    const b = await build(dir, { ...(st.text ? { state: st.text } : {}), ...(st.leftOut ? { leftOut: st.leftOut } : {}) })
    expect(textOf(b)).not.toContain('VAULT-STATE-TEXT')
    expect(textOf(b)).not.toContain('OLD-STATE-TEXT')
    expect(b.warnings).toContain(`the newest state note (memory/state-new.md) was left out: ${ENC}`)
    const home = await temp('home')
    const check = await checkAgentPackage(home, 'helperbot', dir, NOW)
    expect(check.lines.join('\n')).toContain(`State: none (the newest state note (memory/state-new.md) is ${ENC}`)
  })

  test('a plain newest note still goes in', async () => {
    const { dir } = await makeBrain('*.png binary\n')
    await writeFile(join(dir, 'memory', 'state-new.md'), 'PLAIN-STATE-TEXT\n')
    expect((await stateFor(dir)).text).toBe('PLAIN-STATE-TEXT\n')
  })
})

describe('2. board cards', () => {
  async function withCards(attrs: (tasks: string) => string) {
    const { brain, dir } = await makeBrain('')
    await changeBoard(dir, { action: 'add', title: 'Plain tomatoes', description: 'PLAIN-CARD-TEXT' }, new Date(NOW))
    await changeBoard(dir, { action: 'add', title: 'Vault beans', description: 'VAULT-CARD-TEXT' }, new Date(NOW))
    const board = await loadBoard(dir, 'helperbot')
    const plain = board.tasks.find(t => t.title === 'Plain tomatoes')!
    const vault = board.tasks.find(t => t.title === 'Vault beans')!
    const files = await readdir(tasksDir(dir))
    const vaultFile = files.find(f => /vault/i.test(f))!
    await writeFile(join(brain, '.gitattributes'), attrs(`helperbot/backlog/tasks/${vaultFile.replace(/ /g, '?')}`))
    return { brain, dir, board, plain, vault }
  }

  test('an encrypted related card is dropped and named; a plain one goes in', async () => {
    const { dir, board, plain, vault } = await withCards(f => `${f} filter=git-crypt diff=git-crypt\n`)
    const b = await build(dir, { related: namedCards(`see ${plain.id} and ${vault.id}`, board) })
    expect(textOf(b)).toContain('PLAIN-CARD-TEXT')
    expect(textOf(b)).not.toContain('VAULT-CARD-TEXT')
    expect(b.parts.some(p => p.path === `cards/${vault.id.toUpperCase()}.md`)).toBe(false)
    expect(b.warnings).toContain(`card ${vault.id.toUpperCase()} was left out: ${ENC}`)
  })

  test('an encrypted job card: no package for another computer, with a plain error; on this computer it goes in', async () => {
    const { dir, vault } = await withCards(f => `${f} filter=git-crypt diff=git-crypt\n`)
    const err = await build(dir, { worker: 'demo-linux' }, vault).catch(e => e)
    expect(err).toBeInstanceOf(PackageError)
    expect((err as Error).message).toContain(`${vault.id} is ${ENC}, so it cannot go to another computer`)
    const local = await build(dir, {}, vault)
    expect(textOf(local)).toContain('VAULT-CARD-TEXT')
  })

  test('the job route refuses a run of an encrypted card on another computer before any prompt is made; the preview says the same', async () => {
    const { dir, vault, plain } = await withCards(f => `${f} filter=git-crypt diff=git-crypt\n`)
    const home = await temp('jobs-home')
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? dir : null) })
    const owner = { access: 'full', via: 'session', signIn: true } as const
    const post = async (path: string, b: object) => {
      const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW }))!
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }
    const r = await post('/api/jobs', { on: 'demo-linux', prompt: 'go', bot: 'helperbot', card: vault.id })
    expect([r.status, r.body.error]).toEqual([409, expect.any(String)])
    expect(r.body.reason).toBe('card-encrypted')
    expect(r.body.error).toContain(`${vault.id} is ${ENC}`)
    expect(JSON.stringify(r.body)).not.toContain('VAULT-CARD-TEXT')
    expect(await jobs.list()).toEqual([])
    const preview = await post('/api/jobs/package', { on: 'demo-linux', bot: 'helperbot', card: vault.id })
    expect(preview.status).toBe(422)
    expect(preview.body.error).toContain('cannot go to another computer')
    // A plain card is not refused for being a card.
    const ok = await post('/api/jobs/package', { on: 'demo-linux', bot: 'helperbot', card: plain.id })
    expect(ok.status).toBe(200)
  })
})

describe('3. a skill that is its own clone', () => {
  test('its .git (folder or file, any letter case) is never packed', async () => {
    const { dir } = await makeBrain('')
    const s1 = join(dir, '.claude', 'skills', 'cloned')
    await mkdir(join(s1, '.git', 'git-crypt', 'keys'), { recursive: true })
    await writeFile(join(s1, 'SKILL.md'), '---\nname: cloned\ndescription: a cloned skill\n---\nDo the thing.\n')
    await writeFile(join(s1, '.git', 'git-crypt', 'keys', 'default'), 'KEY-BYTES\n')
    await writeFile(join(s1, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    const s2 = join(dir, '.claude', 'skills', 'linked-tree')
    await mkdir(s2, { recursive: true })
    await writeFile(join(s2, 'SKILL.md'), '---\nname: linked-tree\ndescription: x\n---\nText.\n')
    await writeFile(join(s2, '.Git'), 'gitdir: /somewhere/else\n')
    const b = await build(dir)
    expect(b.parts.filter(p => /\.git/i.test(p.path))).toEqual([])
    expect(textOf(b)).not.toContain('KEY-BYTES')
    expect(b.parts.some(p => p.path === 'skills/cloned/SKILL.md')).toBe(true)
    expect(b.warnings).toContain("skills/cloned/.git was left out: a git repository's own folder is never packed")
  })
})

describe('4. a repository git cannot read', () => {
  test('an empty .git folder: git is asked at the work tree around it', async () => {
    const outer = await temp('outer')
    git(outer, 'init', '-q')
    await writeFile(join(outer, '.gitattributes'), 'inner/vault/** filter=git-crypt\n')
    await mkdir(join(outer, 'inner', '.git'), { recursive: true })
    await mkdir(join(outer, 'inner', 'vault'), { recursive: true })
    const p = join(outer, 'inner', 'vault', 'a.md')
    const q = join(outer, 'inner', 'plain.md')
    expect([...await encryptedPaths([p, q])]).toEqual([p])
  })

  test('nowhere git can answer: every .gitattributes above the file counts, up to the root', async () => {
    const top = await temp('above')
    await writeFile(join(top, '.gitattributes'), 'brain/notes/*.md filter=git-crypt\n')
    await mkdir(join(top, 'brain', 'notes'), { recursive: true })
    await writeFile(join(top, 'brain', '.git'), 'not a git folder\n')
    const p = join(top, 'brain', 'notes', 'a.md')
    expect([...await encryptedPaths([p])]).toEqual([p])
  })

  test('a linked worktree git cannot read: its common folder\'s info/attributes counts', async () => {
    const top = await temp('linked')
    const common = join(top, 'main', '.git')
    await mkdir(join(common, 'info'), { recursive: true })
    await mkdir(join(common, 'worktrees', 'w'), { recursive: true })
    await writeFile(join(common, 'info', 'attributes'), 'vault/** filter=git-crypt\n')
    await writeFile(join(common, 'worktrees', 'w', 'commondir'), '../..\n')
    await mkdir(join(top, 'w', 'vault'), { recursive: true })
    await writeFile(join(top, 'w', '.git'), `gitdir: ${join(common, 'worktrees', 'w')}\n`)
    const p = join(top, 'w', 'vault', 'a.md')
    expect([...await encryptedPaths([p])]).toEqual([p])
  })
})

describe('5. git answering short', () => {
  test('exit 0 with nothing, or with a record for another path, is "could not answer", never "nothing encrypted"', async () => {
    const { dir } = await makeBrain('helperbot/memory/vault-*.md filter=git-crypt\n')
    const p = join(dir, 'memory', 'vault-plan.md')
    expect([...await encryptedPaths([p])]).toEqual([p])
    const bin = await temp('fake-git')
    for (const [name, out] of [['silent', ''], ['other', 'printf "other.md\\0filter\\0unspecified\\0"']] as const) {
      await mkdir(join(bin, name))
      await writeFile(join(bin, name, 'git'), `#!/bin/sh\n${out}\nexit 0\n`)
      await chmod(join(bin, name, 'git'), 0o755)
      const hits = await withEnv({ PATH: `${join(bin, name)}:${process.env.PATH}` }, () => encryptedPaths([p]))
      expect([...hits]).toEqual([p])
    }
  })
})

describe('6. paths as the disk spells them', () => {
  test('a note linked in another letter case is checked by its real name', async () => {
    const { brain, dir } = await makeBrain('helperbot/memory/Vault-*.md filter=git-crypt\n')
    // A repository from a case-sensitive disk: git compares the letter case.
    git(brain, 'config', 'core.ignorecase', 'false')
    await writeFile(join(dir, 'memory', 'Vault-Plan.md'), note('vault plan', '', 'VAULT-CASE-TEXT'))
    // On a disk that tells letter case apart, the other spelling is no file at all: nothing to check.
    if (!(await realpath(join(dir, 'memory', 'vault-plan.md')).catch(() => null))) return
    await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [plan](tomato-plan.md)\n- [vault](vault-plan.md)\n')
    const b = await build(dir, {}, undefined, ['vault-plan'])
    expect(textOf(b)).not.toContain('VAULT-CASE-TEXT')
    expect(b.warnings.join('\n')).toContain(ENC)
  })

  test('a name the disk holds decomposed matches an attributes line written composed', async () => {
    const { dir } = await makeBrain('helperbot/memory/caf\u00e9.md filter=git-crypt\n')
    const p = join(dir, 'memory', 'cafe\u0301.md')
    expect([...await encryptedPaths([p])]).toEqual([p])
  })
})

describe('7. the owner\'s own attributes file', () => {
  test('core.attributesFile in the owner\'s global config, and git\'s default place, are honoured', async () => {
    const { dir } = await makeBrain('')
    const cfg = await temp('owner-config')
    await writeFile(join(cfg, 'attributes'), '*.vault.md filter=git-crypt\n')
    await writeFile(join(cfg, 'gitconfig'), `[core]\n\tattributesFile = ${join(cfg, 'attributes')}\n`)
    const p = join(dir, 'memory', 'beans.vault.md')
    const q = join(dir, 'memory', 'tomato-plan.md')
    expect([...await withEnv({ GIT_CONFIG_GLOBAL: join(cfg, 'gitconfig') }, () => encryptedPaths([p, q]))]).toEqual([p])
    await mkdir(join(cfg, 'xdg', 'git'), { recursive: true })
    await writeFile(join(cfg, 'xdg', 'git', 'attributes'), '*.vault.md filter=git-crypt-work\n')
    expect([...await withEnv({ GIT_CONFIG_GLOBAL: '/dev/null', XDG_CONFIG_HOME: join(cfg, 'xdg') }, () => encryptedPaths([p, q]))]).toEqual([p])
  })
})

describe('8. a package: always note nothing links', () => {
  test('is named in the warnings', async () => {
    const { dir } = await makeBrain('helperbot/memory/vault-*.md filter=git-crypt\n')
    await writeFile(join(dir, 'memory', 'vault-always.md'), note('vault always', 'package: always\n', 'VAULT-ALWAYS-TEXT'))
    await writeFile(join(dir, 'memory', 'vault-quiet.md'), note('vault quiet', '', 'VAULT-QUIET-TEXT'))
    const b = await build(dir)
    expect(textOf(b)).not.toContain('VAULT-ALWAYS-TEXT')
    expect(b.warnings).toContain(`memory note 'vault-always' was left out: ${ENC}`)
    // One nothing asked for is not named.
    expect(b.warnings.join('\n')).not.toContain('vault-quiet')
  })
})

describe('brain-check and package-check edges', () => {
  test('an encrypted state/ folder is not working data; a plain one is', async () => {
    const { brain, dir } = await makeBrain('helperbot/state/** filter=git-crypt\n')
    await mkdir(join(dir, 'state'))
    await writeFile(join(dir, 'state', 'run.json'), '{}\n')
    await mkdir(join(dir, 'logs'))
    await writeFile(join(dir, 'logs', 'run.log'), 'x\n')
    git(brain, 'add', '-A')
    const o = { home: join(brain, 'home'), botDir: dir, userHome: join(brain, 'demo-home'), builtIn: [], knows: () => true }
    const where = (await portableChecks(o)).map(f => f.where)
    expect(where).toContain('logs')
    expect(where).not.toContain('state')
  })

  test('the blob check says when it could not run, and how many it did not look at even when the rest are fine', async () => {
    const { brain, dir } = await makeBrain('helperbot/vault/** filter=git-crypt\n')
    await mkdir(join(dir, 'vault'))
    const blob = join(brain, '..', `blob-${Date.now()}.bin`)
    temps.push(blob)
    await writeFile(blob, Buffer.concat([Buffer.from([0x00, 0x47, 0x49, 0x54, 0x43, 0x52, 0x59, 0x50, 0x54, 0x00]), Buffer.from('x')]))
    const sha = git(brain, 'hash-object', '-w', '--no-filters', blob)
    const lines = Array.from({ length: 4 }, (_, i) => `100644 ${sha}\thelperbot/vault/n${i}.md`).join('\n') + '\n'
    const r = Bun.spawnSync(['git', 'update-index', '--index-info'], { cwd: brain, stdin: Buffer.from(lines), env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
    expect(r.exitCode).toBe(0)
    expect(await plainCryptBlobs(dir, 3)).toEqual({ plain: [], unchecked: 1 })
    const bin = await temp('fake-git-2')
    await writeFile(join(bin, 'git'), '#!/bin/sh\nexit 1\n')
    await chmod(join(bin, 'git'), 0o755)
    expect((await withEnv({ PATH: `${bin}:${process.env.PATH}` }, () => plainCryptBlobs(dir))).failed).toBe(true)
  })

  test('the over-300 count is reported even when every file looked at is fine', async () => {
    const { brain, dir } = await makeBrain('helperbot/vault/** filter=git-crypt\n')
    await mkdir(join(dir, 'vault'))
    const blob = join(brain, 'blob.bin')
    await writeFile(blob, Buffer.concat([Buffer.from([0x00, 0x47, 0x49, 0x54, 0x43, 0x52, 0x59, 0x50, 0x54, 0x00]), Buffer.from('x')]))
    const sha = git(brain, 'hash-object', '-w', '--no-filters', blob)
    const lines = Array.from({ length: 302 }, (_, i) => `100644 ${sha}\thelperbot/vault/n${i}.md`).join('\n') + '\n'
    Bun.spawnSync(['git', 'update-index', '--index-info'], { cwd: brain, stdin: Buffer.from(lines), env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
    const o = { home: join(brain, 'home'), botDir: dir, userHome: join(brain, 'demo-home'), builtIn: [], knows: () => true }
    const found = await portableChecks(o)
    expect(found.find(f => f.text.includes('not checked for being held unencrypted'))?.text).toContain('has 2 more files git-crypt keeps')
  })

  test('package-check does not fail for a skill git-crypt keeps', async () => {
    const { dir } = await makeBrain('helperbot/.claude/skills/locked/** filter=git-crypt\n')
    await mkdir(join(dir, '.claude', 'skills', 'locked'), { recursive: true })
    await writeFile(join(dir, '.claude', 'skills', 'locked', 'SKILL.md'), '---\nname: locked\ndescription: x\n---\nVAULT\n')
    const check = await checkAgentPackage(await temp('home2'), 'helperbot', dir, NOW)
    expect(check.problems.join('\n')).not.toContain("skill 'locked'")
    expect(check.lines.join('\n')).toContain('left out on purpose: locked')
  })

  test('a changed .gitattributes changes the package fingerprint', async () => {
    const { brain, dir } = await makeBrain('*.png binary\n')
    const before = await packageFingerprint(dir)
    await writeFile(join(brain, '.gitattributes'), 'helperbot/memory/** filter=git-crypt\n')
    expect(await packageFingerprint(dir)).not.toBe(before)
  })
})

describe('cards whose file is not the obvious one', () => {
  const cardMd = (title: string, ordinal: number) => `---\nid: HB-1\ntitle: ${title}\nstatus: To Do\nordinal: ${ordinal}\n---\n\n## Description\n\n${title}-TEXT\n`

  test('two files with one id, one of them encrypted: the card is refused, whichever file the board shows; the preview on this computer is not', async () => {
    const { dir } = await makeBrain('*vault.md filter=git-crypt\n')
    const tasks = join(dir, 'backlog', 'tasks')
    await mkdir(tasks, { recursive: true })
    await writeFile(join(tasks, 'hb-1 - a.md'), cardMd('PLAIN', 2000))
    await writeFile(join(tasks, 'hb-1 - vault.md'), cardMd('VAULT', 1000))
    const home = await temp('dup-home')
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? dir : null) })
    const post = async (path: string, b: object) => {
      const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), { access: 'full', via: 'session', signIn: true } as const, { seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW }))!
      return { status: res.status, text: await res.text() }
    }
    const r = await post('/api/jobs', { on: 'demo-linux', prompt: 'go', bot: 'helperbot', card: 'HB-1' })
    expect(r.status).toBe(409)
    expect(r.text).toContain('card-encrypted')
    expect(await jobs.list()).toEqual([])
    const board = await loadBoard(dir, 'helperbot')
    const b = await build(dir, { related: [board.tasks.find(t => t.title === 'VAULT')!] })
    expect(textOf(b)).not.toContain('VAULT-TEXT')
    for (const on of ['local', 'this', 'this-computer']) expect((await post('/api/jobs/package', { on, bot: 'helperbot', card: 'HB-1' })).status).toBe(200)
  })

  test('an agent folder that is a link, with its board in the boards folder: the card is checked on the board it came from', async () => {
    const brain = await temp('spaces')
    git(brain, 'init', '-q')
    const real = join(brain, 'agents', 'folder-x')
    await mkdir(real, { recursive: true })
    await writeFile(join(real, 'CLAUDE.md'), '# helperbot\n')
    await mkdir(join(brain, 'boards', 'helperbot', 'tasks'), { recursive: true })
    await mkdir(join(brain, 'boards', 'default'), { recursive: true })
    const link = join(brain, 'linked')
    await symlink(real, link)
    try {
      setBoardsRoot(join(brain, 'boards'))
      noteBot(link, 'helperbot')
      await writeFile(join(tasksDir(link), 'hb-1 - Vault.md'), cardMd('VAULT', 1000))
      const named = { related: (await loadBoard(link, 'helperbot')).tasks }
      expect(named.related.length).toBe(1)
      expect(textOf(await build(link, named))).toContain('VAULT-TEXT')
      await writeFile(join(brain, '.gitattributes'), 'boards/** filter=git-crypt\n')
      const b = await build(link, named)
      expect(textOf(b)).not.toContain('VAULT-TEXT')
      expect(b.warnings).toContain(`card HB-1 was left out: ${ENC}`)
    } finally { setBoardsRoot(null) }
  })

  test('a card with no file cannot be checked, so it is not sent', async () => {
    const { dir } = await makeBrain('')
    await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
    const file = join(dir, 'backlog', 'tasks', 'hb-1 - a.md')
    await writeFile(file, cardMd('GONE', 1000))
    const { related } = await relatedCardsOf(dir, 'helperbot', 'do HB-1')
    const card = (await loadBoard(dir, 'helperbot')).tasks[0]!
    await rm(file)
    const b = await build(dir, { related: related.length ? related : [card] })
    expect(textOf(b)).not.toContain('GONE-TEXT')
    expect(b.warnings.join('\n')).toContain('card HB-1 was left out: its file is not on the agent')
    expect((await build(dir, { worker: 'demo-linux' }, card).catch(e => e)).message).toContain('HB-1 cannot go to another computer')
  })
})

describe('attributes another source would hide', () => {
  test('a core.attributesFile the repository sets counts beside the owner\'s own file', async () => {
    const { brain, dir } = await makeBrain('')
    const cfg = await temp('two-files')
    await writeFile(join(cfg, 'repo-attributes'), '*.vault.md filter=git-crypt\n')
    await writeFile(join(cfg, 'attributes'), '*.png binary\n')
    await writeFile(join(cfg, 'gitconfig'), `[core]\n\tattributesFile = ${join(cfg, 'attributes')}\n`)
    git(brain, 'config', 'core.attributesFile', join(cfg, 'repo-attributes'))
    const p = join(dir, 'memory', 'beans.vault.md')
    expect([...await withEnv({ GIT_CONFIG_GLOBAL: join(cfg, 'gitconfig') }, () => encryptedPaths([p]))]).toEqual([p])
  })

  test('a working repository inside another does not hide what the outer one keeps', async () => {
    const { brain, dir } = await makeBrain('helperbot/memory/vault-*.md filter=git-crypt\n')
    git(dir, 'init', '-q')
    const p = join(dir, 'memory', 'vault-plan.md')
    expect([...await encryptedPaths([p, join(brain, 'plain.md')])]).toEqual([p])
  })
})

describe('what is sent in a shorter form is checked too', () => {
  test('the shared index, and a note cut for its size', async () => {
    const { brain, dir } = await makeBrain('shared/memory/MEMORY.md filter=git-crypt\nhelperbot/memory/vault-*.md filter=git-crypt\n')
    const shared = join(brain, 'shared', 'memory')
    await mkdir(shared, { recursive: true })
    await writeFile(join(shared, 'MEMORY.md'), '- [VAULT-INDEX-TEXT](beans.md)\n')
    await writeFile(join(dir, 'memory', 'vault-big.md'), note('vault big', '', `VAULT-BIG-TEXT\n${'x'.repeat(99)}\n`.repeat(Math.ceil(PACKAGE_LIMITS.noteBytes / 100))))
    await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [plan](tomato-plan.md)\n- [big](vault-big.md)\n')
    const b = await build(dir, { sharedMemoryDir: shared }, undefined, ['shared:index'])
    expect(textOf(b)).not.toContain('VAULT-INDEX-TEXT')
    expect(textOf(b)).not.toContain('VAULT-BIG-TEXT')
    expect(b.warnings).toContain(`the shared memory index was left out: ${ENC}`)
    expect(b.warnings).toContain(`memory note 'vault-big' was left out: ${ENC}`)
  })
})
